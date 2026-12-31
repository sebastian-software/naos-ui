import { describe, expect, it, vi } from "vitest"

import {
  createRouter,
  defineRoutes,
  redirect,
  renderApp,
  route,
  type NaosActionArgs,
  type NaosLoaderArgs,
  type NaosRoute,
  type NaosRouteMatch,
} from "./index.js"

type TestPlatform = {
  /** URLs handed to `location.assign()` / `location.replace()`, in order. */
  readonly documentNavigations: Array<{ readonly href: string; readonly replace: boolean }>
  readonly history: History
  readonly location: Location
  readonly routerPlatform: unknown
  readonly scrollToCalls: Array<{ x: number; y: number }>
  dispatchPopState(): void
  /** The document is about to unload (a reload, or leaving for another one). */
  dispatchPageHide(): void
  /** Pathnames of the history entries, and the index of the current one. */
  entries(): { readonly index: number; readonly paths: string[] }
  setScroll(position: { x: number; y: number }): void
}

function setupRouter() {
  document.body.innerHTML = `
    <nav>
      <a href="/" data-home data-naos-active-match="exact">Home</a>
      <a href="/products/42?tab=details" data-product data-naos-active-match="prefix">Product</a>
    </nav>
    <main data-outlet></main>
  `

  class AppHome extends HTMLElement {}
  class AppProduct extends HTMLElement {
    productId = ""
  }
  class AppNotFound extends HTMLElement {}

  if (!customElements.get("app-home")) customElements.define("app-home", AppHome)
  if (!customElements.get("app-product")) customElements.define("app-product", AppProduct)
  if (!customElements.get("app-not-found")) customElements.define("app-not-found", AppNotFound)

  const routes = defineRoutes([
    {
      path: "/",
      tag: "app-home",
      title: "Home",
    },
    {
      path: "/products/:id",
      tag: "app-product",
      props({ params }) {
        return { productId: params.id }
      },
      attrs({ params }) {
        return { "data-product-id": params.id ?? "" }
      },
      title({ params }) {
        return `Product ${params.id}`
      },
    },
  ] as const)

  const outlet = document.querySelector("[data-outlet]")
  if (!outlet) throw new Error("Missing test outlet.")

  const router = createRouter({
    outlet,
    routes,
    notFound: {
      tag: "app-not-found",
      title: "Missing",
    },
  })

  return { outlet, router }
}

function setupPlatform(
  initialUrl = "https://naos.test/",
  options: { readonly storage?: Pick<Storage, "getItem" | "setItem"> } = {},
): TestPlatform {
  let currentScroll = { x: 0, y: 0 }
  const listeners = new Set<EventListener>()
  const pageHideListeners = new Set<EventListener>()
  const scrollToCalls: Array<{ x: number; y: number }> = []
  const entries: Array<{ href: string; state: unknown }> = [{ href: initialUrl, state: null }]
  let index = 0
  const currentHref = () => entries[index]?.href ?? initialUrl

  const dispatchPopState = () => {
    const event = new PopStateEvent("popstate", { state: entries[index]?.state })
    for (const listener of listeners) listener(event)
  }

  const history = {
    scrollRestoration: "auto",
    get state() {
      return entries[index]?.state ?? null
    },
    back() {
      if (index === 0) return
      index -= 1
      dispatchPopState()
    },
    forward() {
      if (index >= entries.length - 1) return
      index += 1
      dispatchPopState()
    },
    pushState(data: unknown, _unused: string, url?: string | URL | null) {
      const href = url ? new URL(String(url), currentHref()).href : currentHref()
      entries.splice(index + 1)
      entries.push({ href, state: data })
      index = entries.length - 1
    },
    replaceState(data: unknown, _unused: string, url?: string | URL | null) {
      const href = url ? new URL(String(url), currentHref()).href : currentHref()
      entries[index] = { href, state: data }
    },
  } as History

  const documentNavigations: Array<{ href: string; replace: boolean }> = []
  const location = {
    get href() {
      return currentHref()
    },
    assign(url: string | URL) {
      documentNavigations.push({ href: String(url), replace: false })
    },
    replace(url: string | URL) {
      documentNavigations.push({ href: String(url), replace: true })
    },
  } as Location

  const listenersFor = (name: "pagehide" | "popstate") =>
    name === "pagehide" ? pageHideListeners : listeners
  const platform = {
    document,
    history,
    location,
    storage: options.storage ?? null,
    addEventListener: (name: "pagehide" | "popstate", listener: EventListener) => {
      listenersFor(name).add(listener)
    },
    getScrollPosition: () => currentScroll,
    removeEventListener: (name: "pagehide" | "popstate", listener: EventListener) => {
      listenersFor(name).delete(listener)
    },
    scrollTo: (position: { x: number; y: number }) => {
      currentScroll = position
      scrollToCalls.push(position)
    },
  }

  return {
    dispatchPageHide() {
      for (const listener of pageHideListeners) listener(new Event("pagehide"))
    },
    dispatchPopState,
    documentNavigations,
    entries: () => ({ index, paths: entries.map((entry) => new URL(entry.href).pathname) }),
    history,
    location,
    routerPlatform: platform,
    scrollToCalls,
    setScroll(position) {
      currentScroll = position
    },
  }
}

async function waitForRouterWork(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

/** Longer than the pointer has to rest on a link, or the link in the viewport, before it prefetches. */
async function restOnLink(milliseconds = 200): Promise<void> {
  await vi.advanceTimersByTimeAsync(milliseconds)
}

describe("NaosRouter", () => {
  it("matches route params and builds typed hrefs", () => {
    const { router } = setupRouter()

    expect(
      router.href(
        "/products/:id",
        { id: "abc 123" },
        {
          search: { tab: "details" },
        },
      ),
    ).toBe("/products/abc%20123?tab=details")

    const match = router.match("/products/42?tab=details")
    expect(match?.params).toEqual({ id: "42" })
    expect(match?.search.get("tab")).toBe("details")
  })

  it("matches optional and wildcard params with the fallback matcher", () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppDocs extends HTMLElement {}
    class AppFiles extends HTMLElement {}
    if (!customElements.get("app-docs")) customElements.define("app-docs", AppDocs)
    if (!customElements.get("app-files")) customElements.define("app-files", AppFiles)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/docs/:section?", tag: "app-docs" },
        { path: "/files/:path*", tag: "app-files" },
      ] as const),
    })

    expect(router.match("/docs")?.params).toEqual({})
    expect(router.match("/docs/api")?.params).toEqual({ section: "api" })
    expect(router.match("/files/guides/router")?.params).toEqual({ path: "guides/router" })
  })

  it("mounts custom element route views and updates active anchors", async () => {
    const { outlet, router } = setupRouter()
    const commits: NaosRouteMatch[] = []
    router.addEventListener("naos:navigationcommit", (event) => {
      commits.push((event as CustomEvent<{ match: NaosRouteMatch }>).detail.match)
    })

    await router.navigate("/products/42?tab=details")

    const element = outlet.firstElementChild as HTMLElement & {
      naosRoute?: NaosRouteMatch
      productId?: string
    }
    expect(element.tagName.toLowerCase()).toBe("app-product")
    expect(element.productId).toBe("42")
    expect(element.getAttribute("data-product-id")).toBe("42")
    expect(element.naosRoute?.params).toEqual({ id: "42" })
    expect(document.title).toBe("Product 42")
    expect(document.querySelector("[data-product]")?.hasAttribute("data-active")).toBe(true)
    expect(commits).toHaveLength(1)
  })

  it("runs route loaders before mounting and exposes loader data", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppLoaded extends HTMLElement {
      routeData: unknown
    }
    if (!customElements.get("app-loaded")) customElements.define("app-loaded", AppLoaded)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/loaded/:id",
          tag: "app-loaded",
          loader({ params, request, search }) {
            expect(request.method).toBe("GET")
            return {
              id: params.id,
              tab: search.get("tab"),
            }
          },
          props({ data }) {
            return { routeData: data }
          },
          title({ data }) {
            const loaded = data as { id: string }
            return `Loaded ${loaded.id}`
          },
        },
      ] as const),
    })

    const match = await router.navigate("/loaded/42?tab=details")
    const element = outlet.firstElementChild as AppLoaded & { naosRoute?: NaosRouteMatch }

    expect(match?.data).toEqual({ id: "42", tab: "details" })
    expect(element.routeData).toEqual({ id: "42", tab: "details" })
    expect(element.naosRoute?.data).toEqual({ id: "42", tab: "details" })
    expect(document.title).toBe("Loaded 42")
  })

  it("runs route actions and revalidates loader data", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppAction extends HTMLElement {}
    if (!customElements.get("app-action")) customElements.define("app-action", AppAction)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let loaderRuns = 0
    const actionCommits: NaosRouteMatch[] = []
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/actions/:id",
          tag: "app-action",
          loader({ params }) {
            loaderRuns += 1
            return { id: params.id, loaderRuns }
          },
          action({ formData, params, request }) {
            expect(request.method).toBe("POST")
            return {
              id: params.id,
              note: String(formData.get("note") ?? ""),
            }
          },
        },
      ] as const),
    })
    router.addEventListener("naos:actioncommit", (event) => {
      actionCommits.push((event as CustomEvent<{ match: NaosRouteMatch }>).detail.match)
    })

    const match = await router.submit("/actions/42", {
      formData: { note: "ship faster" },
      method: "post",
    })

    const element = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
    expect(match?.actionData).toEqual({ id: "42", note: "ship faster" })
    expect(match?.data).toEqual({ id: "42", loaderRuns: 1 })
    expect(element.naosRoute?.actionData).toEqual({ id: "42", note: "ship faster" })
    expect(actionCommits).toHaveLength(1)
    expect(actionCommits[0]?.actionData).toEqual({ id: "42", note: "ship faster" })
  })

  it("follows action redirects through the router", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppHome extends HTMLElement {}
    class AppSave extends HTMLElement {}
    if (!customElements.get("app-redirect-home"))
      customElements.define("app-redirect-home", AppHome)
    if (!customElements.get("app-save")) customElements.define("app-save", AppSave)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-redirect-home" },
        {
          path: "/save",
          tag: "app-save",
          action() {
            return redirect("/", { replace: true })
          },
        },
      ] as const),
    })

    const match = await router.submit("/save", { formData: {}, method: "post" })

    expect(match?.url.pathname).toBe("/")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-redirect-home")
  })

  it("intercepts explicit data action forms", async () => {
    document.body.innerHTML = `
      <section data-root>
        <form data-naos-action action="/forms/42" method="post">
          <input name="note" value="from form">
          <button>Save</button>
        </form>
        <main data-outlet></main>
      </section>
    `

    class AppForm extends HTMLElement {}
    if (!customElements.get("app-form")) customElements.define("app-form", AppForm)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const form = document.querySelector("form")
    if (!outlet || !linkRoot || !form) throw new Error("Missing test form setup.")

    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([
        {
          path: "/forms/:id",
          tag: "app-form",
          action({ formData, params }) {
            return {
              id: params.id,
              note: String(formData.get("note") ?? ""),
            }
          },
        },
      ] as const),
    })

    const actionCommit = new Promise<NaosRouteMatch>((resolve) => {
      router.addEventListener(
        "naos:actioncommit",
        (event) => {
          resolve((event as CustomEvent<{ match: NaosRouteMatch }>).detail.match)
        },
        { once: true },
      )
    })
    router.start()
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))

    await expect(actionCommit).resolves.toMatchObject({
      actionData: { id: "42", note: "from form" },
    })
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-form")
  })

  it("routes each submitter to its effective action and method", async () => {
    document.body.innerHTML = `
      <form data-naos-action method="post" action="/fallback" target="_blank">
        <input name="note" value="Saved text">
        <button name="intent" value="save" formaction="/save" formtarget="_SELF">Save</button>
        <input type="submit" name="intent" value="preview" formaction="/preview" formmethod="get" formtarget="">
      </form>
      <main data-outlet></main>
    `
    const form = document.querySelector("form")!
    const save = form.querySelector("button")!
    const preview = form.querySelector<HTMLInputElement>('input[type="submit"]')!
    const outlet = document.querySelector("[data-outlet]")!
    customElements.define("app-submit-override", class extends HTMLElement {})
    const saveAction = vi.fn(({ request, formData }: NaosActionArgs) => ({
      method: request.method,
      note: String(formData.get("note")),
      intent: String(formData.get("intent")),
    }))
    const previewLoader = vi.fn(({ request, search }: NaosLoaderArgs) => ({
      method: request.method,
      note: search.get("note"),
      intent: search.get("intent"),
    }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/save", tag: "app-submit-override", action: saveAction },
        { path: "/preview", tag: "app-submit-override", loader: previewLoader },
      ] as const),
    })

    router.start()
    try {
      const dispatcher = (submitter: HTMLElement) =>
        form.dispatchEvent(
          new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true }),
        )
      expect(dispatcher(save)).toBe(false)
      await vi.waitFor(() =>
        expect(saveAction).toHaveReturnedWith({
          method: "POST",
          note: "Saved text",
          intent: "save",
        }),
      )
      expect(dispatcher(preview)).toBe(false)
      await vi.waitFor(() =>
        expect(previewLoader).toHaveReturnedWith({
          method: "GET",
          note: "Saved text",
          intent: "preview",
        }),
      )
      expect(saveAction).toHaveBeenCalledTimes(1)
      expect(previewLoader).toHaveBeenCalledTimes(1)
    } finally {
      router.stop()
    }
  })

  it("leaves submitter overrides that need native submission alone", () => {
    document.body.innerHTML = `
      <form data-naos-action method="post" action="/save">
        <button formtarget="_blank">New tab</button>
        <button formmethod="dialog">Close dialog</button>
        <button formaction="https://example.org/elsewhere">External action</button>
        <button formaction="http://[">Invalid action</button>
      </form>
      <main data-outlet></main>
    `
    const form = document.querySelector("form")!
    const action = vi.fn()
    customElements.define("app-submit-native", class extends HTMLElement {})
    const router = createRouter({
      outlet: document.querySelector("[data-outlet]")!,
      routes: defineRoutes([{ path: "/save", tag: "app-submit-native", action }] as const),
    })

    router.start()
    try {
      for (const submitter of form.querySelectorAll("button")) {
        const event = new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true })
        form.dispatchEvent(event)
        expect(event.defaultPrevented, submitter.textContent ?? "").toBe(false)
      }
      expect(action).not.toHaveBeenCalled()
    } finally {
      router.stop()
    }
  })

  it("lets same-page hash links use native fragment navigation", () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="#details" data-fragment>Details</a>
        <main data-outlet></main>
      </section>
    `

    class AppHome extends HTMLElement {}
    if (!customElements.get("app-hash-home")) customElements.define("app-hash-home", AppHome)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const anchor = document.querySelector("[data-fragment]")
    if (!outlet || !linkRoot || !anchor) throw new Error("Missing test hash-link setup.")

    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-hash-home" }] as const),
    })

    router.start()
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    anchor.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    router.stop()
  })

  it("lets unmatched same-origin links fall through to native navigation", () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="https://naos.test/invoices/42.pdf" data-unmatched>Download invoice</a>
        <main data-outlet></main>
      </section>
    `

    class AppHome extends HTMLElement {}
    if (!customElements.get("app-unmatched-link-home"))
      customElements.define("app-unmatched-link-home", AppHome)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const anchor = document.querySelector("[data-unmatched]")
    if (!outlet || !linkRoot || !anchor) throw new Error("Missing test link setup.")

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-unmatched-link-home" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    try {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true })
      anchor.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    } finally {
      router.stop()
    }
  })

  it("lets unmatched data action forms fall through to native submission", () => {
    document.body.innerHTML = `
      <section data-root>
        <form data-naos-action action="https://naos.test/logout" method="post">
          <button>Log out</button>
        </form>
        <main data-outlet></main>
      </section>
    `

    class AppHome extends HTMLElement {}
    if (!customElements.get("app-unmatched-form-home"))
      customElements.define("app-unmatched-form-home", AppHome)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const form = document.querySelector("form")
    if (!outlet || !linkRoot || !form) throw new Error("Missing test form setup.")

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-unmatched-form-home" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    try {
      const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    } finally {
      router.stop()
    }
  })

  it("still intercepts unmatched same-origin links when a notFound route exists", () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="https://naos.test/nowhere" data-unmatched-not-found>Nowhere</a>
        <main data-outlet></main>
      </section>
    `

    class AppHome extends HTMLElement {}
    class AppNotFound extends HTMLElement {}
    if (!customElements.get("app-unmatched-not-found-home"))
      customElements.define("app-unmatched-not-found-home", AppHome)
    if (!customElements.get("app-unmatched-not-found-page"))
      customElements.define("app-unmatched-not-found-page", AppNotFound)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const anchor = document.querySelector("[data-unmatched-not-found]")
    if (!outlet || !linkRoot || !anchor) throw new Error("Missing test link setup.")

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      linkRoot,
      notFound: { tag: "app-unmatched-not-found-page" },
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-unmatched-not-found-home" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    try {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true })
      anchor.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    } finally {
      router.stop()
    }
  })

  it("intercepts unmatched GET action forms for notFound but leaves unmatched POST forms native", () => {
    document.body.innerHTML = `
      <section data-root>
        <form data-naos-action action="https://naos.test/search" method="get"></form>
        <form data-naos-action action="https://naos.test/logout" method="post"></form>
        <main data-outlet></main>
      </section>
    `

    class AppHome extends HTMLElement {}
    class AppNotFound extends HTMLElement {}
    if (!customElements.get("app-unmatched-post-home"))
      customElements.define("app-unmatched-post-home", AppHome)
    if (!customElements.get("app-unmatched-post-not-found"))
      customElements.define("app-unmatched-post-not-found", AppNotFound)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const [getForm, postForm] = document.querySelectorAll("form")
    if (!outlet || !linkRoot || !getForm || !postForm) throw new Error("Missing test form setup.")

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      linkRoot,
      notFound: { tag: "app-unmatched-post-not-found" },
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-unmatched-post-home" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    try {
      const getEvent = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      getForm.dispatchEvent(getEvent)
      expect(getEvent.defaultPrevented).toBe(true)

      // `notFound` has no action, so the server has to handle the POST.
      const postEvent = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      postForm.dispatchEvent(postEvent)
      expect(postEvent.defaultPrevented).toBe(false)
    } finally {
      router.stop()
    }
  })

  it("restores scroll positions when traversing history entries", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppScrollA extends HTMLElement {}
    class AppScrollB extends HTMLElement {}
    if (!customElements.get("app-scroll-a")) customElements.define("app-scroll-a", AppScrollA)
    if (!customElements.get("app-scroll-b")) customElements.define("app-scroll-b", AppScrollB)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform("https://naos.test/a")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-scroll-a" },
        { path: "/b", tag: "app-scroll-b" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 128 })

    await router.navigate("/b")
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 0 })

    platform.setScroll({ x: 0, y: 512 })
    platform.history.back()
    await waitForRouterWork()

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-scroll-a")
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 128 })
    expect(platform.history.scrollRestoration).toBe("manual")

    router.stop()
    expect(platform.history.scrollRestoration).toBe("auto")
  })

  it("uses a configured scroll restoration key strategy", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppKeyedA extends HTMLElement {}
    class AppKeyedB extends HTMLElement {}
    if (!customElements.get("app-keyed-a")) customElements.define("app-keyed-a", AppKeyedA)
    if (!customElements.get("app-keyed-b")) customElements.define("app-keyed-b", AppKeyedB)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const getKey = vi.fn(({ url }: { url: URL }) => `${url.pathname}${url.search}`)
    const platform = setupPlatform("https://naos.test/a?tab=one")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-keyed-a" },
        { path: "/b", tag: "app-keyed-b" },
      ] as const),
      scrollRestoration: { getKey },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 4, y: 240 })

    await router.navigate("/b?tab=two")
    platform.history.back()
    await waitForRouterWork()

    expect(getKey).toHaveBeenCalled()
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 4, y: 240 })

    router.stop()
  })

  it("scrolls new navigations to hash targets and can skip scroll restoration per navigation", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    class AppHashTarget extends HTMLElement {
      connectedCallback() {
        this.innerHTML = `<article><h1 id="details">Details</h1></article>`
      }
    }
    class AppManualScroll extends HTMLElement {}
    if (!customElements.get("app-hash-target"))
      customElements.define("app-hash-target", AppHashTarget)
    if (!customElements.get("app-manual-scroll"))
      customElements.define("app-manual-scroll", AppManualScroll)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/details", tag: "app-hash-target" },
        { path: "/manual", tag: "app-manual-scroll" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    await router.navigate("/details#details")
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(platform.scrollToCalls).toHaveLength(0)

    await router.navigate("/manual", { scroll: false })
    expect(platform.scrollToCalls).toHaveLength(0)
  })

  it("moves focus to route targets and falls back to headings", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppFocused extends HTMLElement {
      connectedCallback() {
        this.innerHTML = `<article><button data-focus-target>Save</button></article>`
      }
    }
    class AppFallbackFocus extends HTMLElement {
      connectedCallback() {
        this.innerHTML = `<article><h1>Fallback heading</h1></article>`
      }
    }
    if (!customElements.get("app-focused")) customElements.define("app-focused", AppFocused)
    if (!customElements.get("app-fallback-focus"))
      customElements.define("app-fallback-focus", AppFallbackFocus)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/focused", tag: "app-focused", focusTarget: "[data-focus-target]" },
        { path: "/fallback", tag: "app-fallback-focus", focusTarget: "[data-missing]" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    await router.navigate("/focused")
    expect(document.activeElement?.getAttribute("data-focus-target")).toBe("")

    await router.navigate("/fallback")
    expect(document.activeElement?.tagName.toLowerCase()).toBe("h1")
  })

  it("can disable scroll and focus restoration for manually controlled apps", async () => {
    document.body.innerHTML = `<button data-before>Before</button><main data-outlet></main>`

    class AppDisabledRestoration extends HTMLElement {
      connectedCallback() {
        this.innerHTML = `<article><h1>Manual</h1></article>`
      }
    }
    if (!customElements.get("app-disabled-restoration")) {
      customElements.define("app-disabled-restoration", AppDisabledRestoration)
    }

    const outlet = document.querySelector("[data-outlet]")
    const before = document.querySelector<HTMLElement>("[data-before]")
    if (!outlet || !before) throw new Error("Missing test outlet.")
    before.focus()

    const platform = setupPlatform()
    const router = createRouter({
      focusRestoration: false,
      outlet,
      routes: defineRoutes([{ path: "/manual", tag: "app-disabled-restoration" }] as const),
      scrollRestoration: false,
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    await router.navigate("/manual")

    expect(platform.scrollToCalls).toHaveLength(0)
    expect(document.activeElement).toBe(before)
  })

  it("replaces an action URL query string for GET submissions", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppSearch extends HTMLElement {}
    if (!customElements.get("app-search")) customElements.define("app-search", AppSearch)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/search", tag: "app-search" }] as const),
    })

    const match = await router.submit("/search?q=old&page=1", {
      formData: { q: "new" },
      method: "get",
    })

    expect(match?.url.search).toBe("?q=new")
  })

  it("commits the error route for cyclic guard redirects", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppPage extends HTMLElement {}
    class AppError extends HTMLElement {}
    if (!customElements.get("app-loop-page")) customElements.define("app-loop-page", AppPage)
    if (!customElements.get("app-loop-error")) customElements.define("app-loop-error", AppError)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-loop-page", canEnter: () => "/b" },
        { path: "/b", tag: "app-loop-page", canEnter: () => "/a" },
      ] as const),
      error: {
        tag: "app-loop-error",
      },
    })

    const match = await router.navigate("/a")

    expect(match?.route.tag).toBe("app-loop-error")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-loop-error")
  })

  it("does not abort a committed navigation when navigating again", async () => {
    const { router } = setupRouter()
    const aborts: number[] = []
    router.addEventListener("naos:navigationabort", (event) => {
      const navigation = (event as CustomEvent<{ navigation: NaosRouteMatch["navigation"] }>).detail
        .navigation
      aborts.push(navigation.id)
    })

    await router.navigate("/products/42")
    await router.navigate("/")

    expect(aborts).toHaveLength(0)
  })

  it("mounts not-found views for unmatched app URLs", async () => {
    const { outlet, router } = setupRouter()

    await router.navigate("/missing")

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-not-found")
    expect(document.title).toBe("Missing")
  })

  it("prevents stale async route loads from committing", async () => {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppSlow extends HTMLElement {}
    class AppFast extends HTMLElement {}
    if (!customElements.get("app-slow")) customElements.define("app-slow", AppSlow)
    if (!customElements.get("app-fast")) customElements.define("app-fast", AppFast)

    let resolveSlow: () => void = () => {
      throw new Error("Slow route resolver was not assigned.")
    }
    const routes = defineRoutes([
      {
        path: "/slow",
        tag: "app-slow",
        load() {
          return new Promise<void>((resolve) => {
            resolveSlow = resolve
          })
        },
      },
      {
        path: "/fast",
        tag: "app-fast",
      },
    ] as const)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({ outlet, routes })
    const slowNavigation = router.navigate("/slow")
    await router.navigate("/fast")

    resolveSlow()
    await slowNavigation

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-fast")
  })
})

describe("prefetch", () => {
  function setupLoaderRoute(prefetchTtl?: number) {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppPrefetched extends HTMLElement {}
    if (!customElements.get("app-prefetched"))
      customElements.define("app-prefetched", AppPrefetched)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const loader = vi.fn(({ params }: { params: { id?: string } }) => ({ id: params.id }))
    const router = createRouter({
      outlet,
      prefetchTtl,
      routes: defineRoutes([
        { path: "/items/:id", tag: "app-prefetched", loader },
        { path: "/", tag: "app-prefetched" },
      ] as const),
    })
    return { loader, outlet, router }
  }

  it("reuses prefetched loader data on the next navigation without re-running the loader", async () => {
    const { loader, outlet, router } = setupLoaderRoute()

    await router.prefetch("/items/7")
    expect(loader).toHaveBeenCalledTimes(1)
    expect(outlet.firstElementChild).toBeNull()

    const match = await router.navigate("/items/7")
    expect(loader).toHaveBeenCalledTimes(1)
    expect(match?.data).toEqual({ id: "7" })

    await router.navigate("/")
    await router.navigate("/items/7")
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it("expires prefetched loader data after the configured window", async () => {
    vi.useFakeTimers()
    try {
      const { loader, router } = setupLoaderRoute(50)

      await router.prefetch("/items/7")
      vi.advanceTimersByTime(51)
      await router.navigate("/items/7")

      expect(loader).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("only warms modules when loader-data caching is disabled", async () => {
    const { loader, router } = setupLoaderRoute(0)

    await router.prefetch("/items/7")
    expect(loader).not.toHaveBeenCalled()

    await router.navigate("/items/7")
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it("aborts an in-flight prefetch when a navigation supersedes it", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppSuperseded extends HTMLElement {}
    if (!customElements.get("app-superseded"))
      customElements.define("app-superseded", AppSuperseded)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let loaderSignal: AbortSignal | null = null
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/pending",
          tag: "app-superseded",
          loader({ navigation }) {
            loaderSignal = navigation.signal
            return new Promise((_resolve, reject) => {
              navigation.signal.addEventListener(
                "abort",
                () => reject(new Error("Prefetch aborted.")),
                { once: true },
              )
            })
          },
        },
        { path: "/", tag: "app-superseded" },
      ] as const),
    })

    const prefetching = router.prefetch("/pending").catch(() => {})
    await waitForRouterWork()
    expect(loaderSignal).not.toBeNull()
    expect(loaderSignal!.aborted).toBe(false)

    await router.navigate("/")
    expect(loaderSignal!.aborted).toBe(true)
    await prefetching
  })

  it("runs the loader once for concurrent prefetches of the same URL", async () => {
    const { loader, router } = setupLoaderRoute()

    await Promise.all([
      router.prefetch("/items/7"),
      router.prefetch("/items/7"),
      router.prefetch("/items/7"),
    ])

    expect(loader).toHaveBeenCalledTimes(1)
  })

  it("aborts a consumed in-flight prefetch when a later navigation supersedes it", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppConsumed extends HTMLElement {}
    if (!customElements.get("app-consumed")) customElements.define("app-consumed", AppConsumed)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let loaderSignal: AbortSignal | null = null
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/slow-data",
          tag: "app-consumed",
          loader({ navigation }) {
            loaderSignal = navigation.signal
            return new Promise((_resolve, reject) => {
              navigation.signal.addEventListener(
                "abort",
                () => reject(new Error("Prefetch aborted.")),
                { once: true },
              )
            })
          },
        },
        { path: "/", tag: "app-consumed" },
      ] as const),
    })

    const prefetching = router.prefetch("/slow-data").catch(() => {})
    await waitForRouterWork()
    expect(loaderSignal).not.toBeNull()

    // Consume the in-flight prefetch, then navigate away before it settles.
    const consuming = router.navigate("/slow-data")
    await waitForRouterWork()
    expect(loaderSignal!.aborted).toBe(false)

    await router.navigate("/")
    expect(loaderSignal!.aborted).toBe(true)
    await expect(consuming).resolves.toBeNull()
    await prefetching
  })

  it("starts prefetch from hover and focus triggers without committing UI", async () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="/items/1" data-naos-prefetch="hover" data-hover>Hover</a>
        <a href="/items/2" data-naos-prefetch="focus" data-focus>Focus</a>
        <main data-outlet></main>
      </section>
    `
    class AppTriggered extends HTMLElement {}
    if (!customElements.get("app-triggered")) customElements.define("app-triggered", AppTriggered)

    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const hoverAnchor = document.querySelector("[data-hover]")
    const focusAnchor = document.querySelector("[data-focus]")
    if (!outlet || !linkRoot || !hoverAnchor || !focusAnchor)
      throw new Error("Missing prefetch setup.")

    const loader = vi.fn(({ params }: { params: { id?: string } }) => ({ id: params.id }))
    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-triggered", loader }] as const),
    })
    router.start()
    await waitForRouterWork()
    const mountedBefore = outlet.firstElementChild

    vi.useFakeTimers()
    try {
      hoverAnchor.dispatchEvent(new Event("pointerover", { bubbles: true }))
      await restOnLink()
      focusAnchor.dispatchEvent(new Event("focusin", { bubbles: true }))
      await restOnLink()
    } finally {
      vi.useRealTimers()
    }

    expect(loader).toHaveBeenCalledTimes(2)
    expect(
      loader.mock.calls.map(([args]) => (args as { params: { id?: string } }).params.id),
    ).toEqual(["1", "2"])
    expect(outlet.firstElementChild).toBe(mountedBefore)

    router.stop()
  })

  it("starts prefetch when viewport-mode links become visible", async () => {
    const observed: Element[] = []
    let intersect: (targets: Element[], isIntersecting?: boolean) => void = () => {}
    class FakeIntersectionObserver {
      #callback: IntersectionObserverCallback
      constructor(callback: IntersectionObserverCallback) {
        this.#callback = callback
        intersect = (targets, isIntersecting = true) => {
          this.#callback(
            targets.map((target) => ({ isIntersecting, target }) as IntersectionObserverEntry),
            this as unknown as IntersectionObserver,
          )
        }
      }
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)

    try {
      document.body.innerHTML = `
        <section data-root>
          <a href="/items/9" data-naos-prefetch="viewport" data-viewport>Viewport</a>
          <main data-outlet></main>
        </section>
      `
      class AppViewport extends HTMLElement {}
      if (!customElements.get("app-viewport")) customElements.define("app-viewport", AppViewport)

      const outlet = document.querySelector("[data-outlet]")
      const linkRoot = document.querySelector("[data-root]")
      const anchor = document.querySelector("[data-viewport]")
      if (!outlet || !linkRoot || !anchor) throw new Error("Missing viewport setup.")

      const loader = vi.fn(() => ({ ready: true }))
      const router = createRouter({
        linkRoot,
        outlet,
        routes: defineRoutes([{ path: "/items/:id", tag: "app-viewport", loader }] as const),
      })
      router.start()
      await waitForRouterWork()

      expect(observed).toContain(anchor)
      vi.useFakeTimers()
      // Scrolls past.
      intersect([anchor])
      await restOnLink(100)
      intersect([anchor], false)
      await restOnLink()
      expect(loader).not.toHaveBeenCalled()

      intersect([anchor])
      await restOnLink()
      expect(loader).toHaveBeenCalledTimes(1)

      // The page that loads by itself doesn't need it.
      intersect([anchor])
      const navigation = router.navigate("/items/9")
      await restOnLink()
      await navigation
      expect(loader).toHaveBeenCalledTimes(1)
      // Nor does the page that is open, also while another one loads.
      let finish: (data: { ready: boolean }) => void = () => {}
      loader.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)) as unknown as { ready: boolean },
      )
      intersect([anchor])
      const next = router.navigate("/items/10")
      await restOnLink()
      finish({ ready: true })
      await next
      expect(loader).toHaveBeenCalledTimes(2)
      loader.mockClear()

      // Stopped while a link waits.
      intersect([anchor])
      router.stop()
      await restOnLink()
      expect(loader).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it("doesn't prefetch links that were left or removed, nor during a submission", async () => {
    class AppLeft extends HTMLElement {}
    if (!customElements.get("app-left")) customElements.define("app-left", AppLeft)
    document.body.innerHTML = `
      <button>Outside</button>
      <section data-root><nav></nav><main data-outlet></main></section>
    `
    const linkRoot = document.querySelector("[data-root]")!
    const nav = linkRoot.querySelector("nav")!
    const loader = vi.fn(({ params }: { params: { id?: string } }) => params.id)
    const router = createRouter({
      linkRoot,
      outlet: document.querySelector("[data-outlet]")!,
      routes: defineRoutes([
        { path: "/left/:id", tag: "app-left", loader, action: () => "saved" },
      ] as const),
    })
    const loaded = () => loader.mock.calls.splice(0).map(([{ params }]) => params.id)
    /** A new link that has the focus or the pointer. */
    const enter = (trigger: "focus" | "hover", root: ParentNode = nav) => {
      root.replaceChildren()
      const link = document.createElement("a")
      link.href = "/left/1"
      link.dataset.naosPrefetch = trigger
      root.append(link)
      const type = trigger === "focus" ? "focusin" : "pointerover"
      link.dispatchEvent(new Event(type, { bubbles: true, composed: true }))
      return link
    }
    router.start()
    await waitForRouterWork()
    vi.useFakeTimers()
    try {
      enter("focus").remove()
      await restOnLink()
      expect(loaded()).toEqual([])

      const host = document.createElement("div")
      nav.replaceChildren(host)
      enter("focus", host.attachShadow({ mode: "open" }))
      host.remove()
      await restOnLink()
      expect(loaded()).toEqual([])

      enter("focus").dispatchEvent(new Event("focusout", { bubbles: true, composed: true }))
      enter("hover").dispatchEvent(new Event("pointerleave"))
      await restOnLink()
      expect(loaded()).toEqual([])

      const link = enter("focus")
      router.stop()
      await restOnLink()
      expect(loaded()).toEqual([])
      router.start()
      link.dispatchEvent(new Event("focusin", { bubbles: true, composed: true }))
      await restOnLink()
      expect(loaded()).toEqual(["1"])

      enter("focus")
      await router.submit("/left/1", { formData: {}, method: "post" })
      expect(loaded()).toEqual(["1"])
      await restOnLink()
      expect(loaded()).toEqual([])
    } finally {
      vi.useRealTimers()
      router.stop()
    }
  })

  it("doesn't prefetch links the pointer only crosses, nor after a click", async () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="/items/1" data-naos-prefetch="hover"><b>1</b><i>1</i></a>
        <a href="/items/2" data-naos-prefetch="hover">2</a>
        <p>Text</p>
        <main data-outlet></main>
      </section>
    `
    class AppCrossed extends HTMLElement {}
    if (!customElements.get("app-crossed")) customElements.define("app-crossed", AppCrossed)
    const linkRoot = document.querySelector("[data-root]")!
    const loader = vi.fn(({ params }: { params: { id?: string } }) => params.id)
    const router = createRouter({
      linkRoot,
      outlet: document.querySelector("[data-outlet]")!,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-crossed", loader }] as const),
    })
    router.start()
    await waitForRouterWork()
    loader.mockClear()
    const loaded = () => loader.mock.calls.map(([{ params }]) => params.id)
    const over = (selector: string) =>
      linkRoot
        .querySelector(selector)!
        .dispatchEvent(new Event("pointerover", { bubbles: true, composed: true }))

    vi.useFakeTimers()
    try {
      over("a b")
      await restOnLink(40)
      over("a:nth-child(2)")
      await restOnLink(40)
      over("p")
      await restOnLink()
      expect(loaded()).toEqual([])

      // Moving inside the link doesn't start over, nor prefetch twice.
      over("a b")
      await restOnLink(40)
      over("a i")
      await restOnLink(40)
      expect(loaded()).toEqual(["1"])
      over("a b")
      await restOnLink()
      expect(loaded()).toEqual(["1"])

      // The navigation loads the data itself.
      over("a:nth-child(2)")
      await router.navigate("/items/2")
      await restOnLink()
      expect(loaded()).toEqual(["1", "2"])
    } finally {
      vi.useRealTimers()
      router.stop()
    }
  })
})

describe("error-view URL semantics", () => {
  function setupErrorRouter(initialUrl = "https://naos.test/") {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppErrorPage extends HTMLElement {}
    class AppErrorView extends HTMLElement {}
    if (!customElements.get("app-error-page")) customElements.define("app-error-page", AppErrorPage)
    if (!customElements.get("app-error-view")) customElements.define("app-error-view", AppErrorView)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform(initialUrl)
    const router = createRouter({
      error: { tag: "app-error-view" },
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-error-page" },
        {
          path: "/broken",
          tag: "app-error-page",
          loader() {
            throw new Error("loader failed")
          },
          action() {
            throw new Error("action failed")
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { outlet, platform, router }
  }

  it("advances the URL when a loader failure commits the error view", async () => {
    const { outlet, platform, router } = setupErrorRouter()

    const match = await router.navigate("/broken")

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-error-view")
    expect(match?.url.pathname).toBe("/broken")
    expect(new URL(platform.location.href).pathname).toBe("/broken")

    platform.history.back()
    await waitForRouterWork()
    expect(new URL(platform.location.href).pathname).toBe("/")
  })

  it("advances the URL when a failed action commits the error view", async () => {
    const { outlet, platform, router } = setupErrorRouter()

    await router.submit("/broken", { formData: {}, method: "post" })

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-error-view")
    expect(new URL(platform.location.href).pathname).toBe("/broken")
  })

  it("yields to a navigation started by a navigationerror listener", async () => {
    const { outlet, platform, router } = setupErrorRouter()
    let recovery: Promise<unknown> = Promise.resolve()
    router.addEventListener(
      "naos:navigationerror",
      () => {
        recovery = router.navigate("/")
      },
      { once: true },
    )

    const errored = await router.navigate("/broken")
    await recovery

    expect(errored).toBeNull()
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-error-page")
    expect(new URL(platform.location.href).pathname).toBe("/")
  })
})

describe("view transitions", () => {
  type TransitionDocument = Omit<Document, "startViewTransition"> & {
    startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
  }

  function setupTransitionRouter() {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppTransition extends HTMLElement {}
    if (!customElements.get("app-transition"))
      customElements.define("app-transition", AppTransition)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-transition" },
        { path: "/next", tag: "app-transition" },
      ] as const),
    })
    return { outlet, router }
  }

  it("navigates normally when the View Transition API is unavailable", async () => {
    const { outlet, router } = setupTransitionRouter()
    const transitionEvents: string[] = []
    router.addEventListener("naos:viewtransitionstart", () => transitionEvents.push("start"))
    router.addEventListener("naos:viewtransitionend", () => transitionEvents.push("end"))

    const match = await router.navigate("/next", { viewTransition: true })

    expect(match?.url.pathname).toBe("/next")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-transition")
    expect(transitionEvents).toEqual([])
    expect(router.activeViewTransition).toBeNull()
  })

  it("exposes transition state and events while a view transition runs", async () => {
    const { router } = setupTransitionRouter()
    const transitionDocument = document as unknown as TransitionDocument
    const startViewTransition = vi.fn((callback: () => void) => {
      callback()
      return { finished: Promise.resolve() }
    })
    transitionDocument.startViewTransition = startViewTransition

    try {
      const observedUrls: Array<string | null> = []
      router.addEventListener("naos:viewtransitionstart", () => {
        observedUrls.push(router.activeViewTransition?.url.pathname ?? null)
      })
      const ends: string[] = []
      router.addEventListener("naos:viewtransitionend", (event) => {
        ends.push((event as CustomEvent<{ url: URL }>).detail.url.pathname)
      })

      await router.navigate("/next", { viewTransition: true })

      expect(startViewTransition).toHaveBeenCalledTimes(1)
      expect(observedUrls).toEqual(["/next"])
      expect(ends).toEqual(["/next"])
      expect(router.activeViewTransition).toBeNull()
    } finally {
      delete transitionDocument.startViewTransition
    }
  })

  it("skips the view transition when reduced motion is preferred", async () => {
    const { outlet, router } = setupTransitionRouter()
    const transitionDocument = document as unknown as TransitionDocument
    const startViewTransition = vi.fn((callback: () => void) => {
      callback()
      return { finished: Promise.resolve() }
    })
    transitionDocument.startViewTransition = startViewTransition
    const matchMedia = vi
      .spyOn(window, "matchMedia")
      .mockReturnValue({ matches: true } as MediaQueryList)

    try {
      await router.navigate("/next", { viewTransition: true })

      expect(startViewTransition).not.toHaveBeenCalled()
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-transition")
    } finally {
      matchMedia.mockRestore()
      delete transitionDocument.startViewTransition
    }
  })
})

describe("nested routes and metadata", () => {
  function setupNestedRouter() {
    document.body.innerHTML = `<main data-outlet></main>`

    class AppShellLayout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-naos-router-outlet]")) {
          this.innerHTML = `<h2>Shell</h2><section data-naos-router-outlet></section>`
        }
      }
    }
    class AppOverview extends HTMLElement {}
    class AppProfile extends HTMLElement {}
    class AppNestedError extends HTMLElement {}
    if (!customElements.get("app-shell-layout"))
      customElements.define("app-shell-layout", AppShellLayout)
    if (!customElements.get("app-overview")) customElements.define("app-overview", AppOverview)
    if (!customElements.get("app-profile")) customElements.define("app-profile", AppProfile)
    if (!customElements.get("app-nested-error"))
      customElements.define("app-nested-error", AppNestedError)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      error: { tag: "app-nested-error" },
      outlet,
      routes: [
        {
          path: "/settings",
          tag: "app-shell-layout",
          meta: { description: "Settings area", title: "Settings" },
          children: [
            { path: "/", tag: "app-overview" },
            {
              path: "/profile/:user",
              tag: "app-profile",
              meta: ({ params }) => ({
                canonical: `https://naos.test/settings/profile/${String(params.user)}`,
                tags: [{ content: "profile", name: "section" }],
                title: `Profile ${String(params.user)}`,
              }),
            },
          ],
        },
        { path: "/", tag: "app-overview" },
      ],
    })
    return { outlet, router }
  }

  it("matches nested children with joined paths and merged params", () => {
    const { router } = setupNestedRouter()

    expect(router.match("/settings/profile/ada")?.params).toEqual({ user: "ada" })
    expect(router.match("/settings")?.route.tag).toBe("app-overview")
    expect(router.match("/settings/profile/ada")?.route.tag).toBe("app-profile")
  })

  it("mounts children into the parent outlet and keeps the layout mounted", async () => {
    const { outlet, router } = setupNestedRouter()

    await router.navigate("/settings")
    const layout = outlet.firstElementChild
    expect(layout?.tagName.toLowerCase()).toBe("app-shell-layout")
    const nestedOutlet = layout?.querySelector("[data-naos-router-outlet]")
    expect(nestedOutlet?.firstElementChild?.tagName.toLowerCase()).toBe("app-overview")

    await router.navigate("/settings/profile/ada")
    expect(outlet.firstElementChild).toBe(layout)
    expect(nestedOutlet?.firstElementChild?.tagName.toLowerCase()).toBe("app-profile")

    await router.navigate("/settings/profile/grace")
    expect(outlet.firstElementChild).toBe(layout)
    expect(
      (nestedOutlet?.firstElementChild as HTMLElement & { naosRoute?: { params: unknown } })
        ?.naosRoute?.params,
    ).toEqual({ user: "grace" })

    await router.navigate("/settings")
    expect(outlet.firstElementChild).toBe(layout)
    expect(nestedOutlet?.firstElementChild?.tagName.toLowerCase()).toBe("app-overview")
  })

  it("supports an explicit outlet() resolver on the parent route", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppExplicitLayout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-slot]")) {
          this.innerHTML = `<div data-slot></div>`
        }
      }
    }
    class AppExplicitChild extends HTMLElement {}
    if (!customElements.get("app-explicit-layout"))
      customElements.define("app-explicit-layout", AppExplicitLayout)
    if (!customElements.get("app-explicit-child"))
      customElements.define("app-explicit-child", AppExplicitChild)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: [
        {
          path: "/area",
          tag: "app-explicit-layout",
          outlet: (element) => element.querySelector("[data-slot]"),
          children: [{ path: "child", tag: "app-explicit-child" }],
        },
      ],
    })

    await router.navigate("/area/child")
    expect(outlet.querySelector("[data-slot]")?.firstElementChild?.tagName.toLowerCase()).toBe(
      "app-explicit-child",
    )
  })

  it("commits the error route when a parent exposes no child outlet", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppNoOutletLayout extends HTMLElement {}
    class AppMissingChild extends HTMLElement {}
    class AppOutletError extends HTMLElement {}
    if (!customElements.get("app-no-outlet-layout"))
      customElements.define("app-no-outlet-layout", AppNoOutletLayout)
    if (!customElements.get("app-missing-child"))
      customElements.define("app-missing-child", AppMissingChild)
    if (!customElements.get("app-outlet-error"))
      customElements.define("app-outlet-error", AppOutletError)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const errors: unknown[] = []
    const router = createRouter({
      error: { tag: "app-outlet-error" },
      outlet,
      routes: [
        {
          path: "/bare",
          tag: "app-no-outlet-layout",
          children: [{ path: "child", tag: "app-missing-child" }],
        },
      ],
    })
    router.addEventListener("naos:navigationerror", (event) => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error)
    })

    await router.navigate("/bare/child")

    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-outlet-error")
    expect(String(errors[0])).toContain("no child outlet")
  })

  it("applies merged route metadata and replaces managed head tags", async () => {
    const { router } = setupNestedRouter()

    await router.navigate("/settings/profile/ada")

    expect(document.title).toBe("Profile ada")
    expect(document.head.querySelector("meta[name='description']")?.getAttribute("content")).toBe(
      "Settings area",
    )
    expect(document.head.querySelector("link[rel='canonical']")?.getAttribute("href")).toBe(
      "https://naos.test/settings/profile/ada",
    )
    expect(document.head.querySelector("meta[name='section']")?.getAttribute("content")).toBe(
      "profile",
    )

    await router.navigate("/settings")
    expect(document.title).toBe("Settings")
    expect(document.head.querySelector("link[rel='canonical']")).toBeNull()
    expect(document.head.querySelector("meta[name='section']")).toBeNull()
    expect(document.head.querySelector("meta[name='description']")?.getAttribute("content")).toBe(
      "Settings area",
    )

    await router.navigate("/")
    expect(document.head.querySelectorAll("[data-naos-router-meta]")).toHaveLength(0)
  })

  it("scopes wildcard children to their parent prefix", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppFilesLayout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-naos-router-outlet]")) {
          this.innerHTML = `<div data-naos-router-outlet></div>`
        }
      }
    }
    class AppFilesFallback extends HTMLElement {}
    class AppOther extends HTMLElement {}
    if (!customElements.get("app-files-layout"))
      customElements.define("app-files-layout", AppFilesLayout)
    if (!customElements.get("app-files-fallback"))
      customElements.define("app-files-fallback", AppFilesFallback)
    if (!customElements.get("app-other")) customElements.define("app-other", AppOther)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: [
        {
          path: "/files",
          tag: "app-files-layout",
          children: [{ path: "*", tag: "app-files-fallback" }],
        },
        { path: "/other", tag: "app-other" },
      ],
    })

    expect(router.match("/other")?.route.tag).toBe("app-other")
    expect(router.match("/files/deep/nested")?.route.tag).toBe("app-files-fallback")

    await router.navigate("/files/deep/nested")
    expect(
      outlet.querySelector("[data-naos-router-outlet]")?.firstElementChild?.tagName.toLowerCase(),
    ).toBe("app-files-fallback")
  })

  it("restores the pre-router title when a route has no title source", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppMetaTitled extends HTMLElement {}
    class AppUntitled extends HTMLElement {}
    if (!customElements.get("app-meta-titled"))
      customElements.define("app-meta-titled", AppMetaTitled)
    if (!customElements.get("app-untitled")) customElements.define("app-untitled", AppUntitled)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    document.title = "Base title"
    const router = createRouter({
      outlet,
      routes: [
        { path: "/titled", tag: "app-meta-titled", meta: { title: "Meta title" } },
        { path: "/plain", tag: "app-untitled" },
      ],
    })

    await router.navigate("/titled")
    expect(document.title).toBe("Meta title")

    await router.navigate("/plain")
    expect(document.title).toBe("Base title")
  })

  it("keeps the leaf title field authoritative over meta titles", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppTitled extends HTMLElement {}
    if (!customElements.get("app-titled")) customElements.define("app-titled", AppTitled)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: [
        {
          path: "/titled",
          tag: "app-titled",
          meta: { title: "From meta" },
          title: "From title",
        },
      ],
    })

    await router.navigate("/titled")
    expect(document.title).toBe("From title")
  })
})

describe("nested route guards, modules and loaders", () => {
  function setupAdminRouter(options: { readonly parentGuard?: () => boolean | string } = {}) {
    document.body.innerHTML = `<main data-outlet></main>`
    const calls: string[] = []

    class AppAdminLayout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-naos-router-outlet]")) {
          this.innerHTML = `<section data-naos-router-outlet></section>`
        }
      }
    }
    class AppAdminUsers extends HTMLElement {}
    class AppAdminLogin extends HTMLElement {}
    if (!customElements.get("app-admin-users"))
      customElements.define("app-admin-users", AppAdminUsers)
    if (!customElements.get("app-admin-login"))
      customElements.define("app-admin-login", AppAdminLogin)

    const parentGuard = vi.fn(options.parentGuard ?? (() => true))
    const childGuard = vi.fn(() => true)
    const parentLoad = vi.fn(() => {
      calls.push("parent:load")
      // The lazy layout module defines its element, like a real dynamic import.
      if (!customElements.get("app-admin-layout"))
        customElements.define("app-admin-layout", AppAdminLayout)
    })
    const parentLoader = vi.fn(({ params }: { params: { team?: string } }) => {
      calls.push("parent:loader")
      return { nav: ["users"], team: params.team }
    })
    const childLoader = vi.fn(() => {
      calls.push("child:loader")
      return { users: ["ada"] }
    })
    const childAction = vi.fn(() => ({ saved: true }))

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: [
        { path: "/login", tag: "app-admin-login" },
        {
          path: "/admin/:team",
          tag: "app-admin-layout",
          canEnter(match) {
            calls.push("parent:canEnter")
            expect(match.route.path).toBe("/admin/:team")
            return parentGuard()
          },
          load: parentLoad,
          loader: parentLoader,
          children: [
            {
              path: "users",
              tag: "app-admin-users",
              canEnter() {
                calls.push("child:canEnter")
                return childGuard()
              },
              loader: childLoader,
              action: childAction,
            },
          ],
        },
      ],
    })
    return {
      calls,
      childAction,
      childGuard,
      childLoader,
      outlet,
      parentGuard,
      parentLoad,
      parentLoader,
      router,
    }
  }

  type DataElement = HTMLElement & { naosRoute?: NaosRouteMatch }

  it("blocks the whole subtree when a layout guard denies", async () => {
    const { calls, childLoader, outlet, parentLoader, router } = setupAdminRouter({
      parentGuard: () => false,
    })

    await expect(router.navigate("/admin/core/users")).resolves.toBeNull()

    expect(calls).toEqual(["parent:canEnter"])
    expect(parentLoader).not.toHaveBeenCalled()
    expect(childLoader).not.toHaveBeenCalled()
    expect(outlet.querySelector("app-admin-users")).toBeNull()
  })

  it("follows a layout guard redirect before running child hooks", async () => {
    const { calls, outlet, router } = setupAdminRouter({ parentGuard: () => "/login" })

    const match = await router.navigate("/admin/core/users")

    expect(match?.route.path).toBe("/login")
    expect(calls).toEqual(["parent:canEnter"])
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-admin-login")
  })

  it("runs every level's guard, module load and loader and gives each layout its own data", async () => {
    const { calls, outlet, parentLoad, router } = setupAdminRouter()

    const match = await router.navigate("/admin/core/users")

    expect(calls.slice(0, 3)).toEqual(["parent:canEnter", "child:canEnter", "parent:load"])
    expect(calls.slice(3).sort()).toEqual(["child:loader", "parent:loader"])
    expect(parentLoad).toHaveBeenCalledTimes(1)
    expect(match?.data).toEqual({ users: ["ada"] })

    const layout = outlet.firstElementChild as DataElement | null
    expect(layout?.tagName.toLowerCase()).toBe("app-admin-layout")
    expect(layout?.naosRoute?.route.path).toBe("/admin/:team")
    expect(layout?.naosRoute?.data).toEqual({ nav: ["users"], team: "core" })

    const leaf = layout?.querySelector("app-admin-users") as DataElement | null
    expect(leaf?.naosRoute?.route.path).toBe("users")
    expect(leaf?.naosRoute?.data).toEqual({ users: ["ada"] })
  })

  it("revalidates layout loaders after a nested action", async () => {
    const { childAction, outlet, parentLoader, router } = setupAdminRouter()
    await router.navigate("/admin/core/users")
    parentLoader.mockClear()

    const match = await router.submit("/admin/core/users", { formData: {}, method: "post" })

    expect(childAction).toHaveBeenCalledTimes(1)
    expect(match?.actionData).toEqual({ saved: true })
    expect(parentLoader).toHaveBeenCalledTimes(1)
    const layout = outlet.firstElementChild as DataElement | null
    expect(layout?.naosRoute?.data).toEqual({ nav: ["users"], team: "core" })
    expect(layout?.naosRoute?.actionData).toBeUndefined()
  })

  it("prefetches and reuses every level's loader data", async () => {
    const { childLoader, outlet, parentLoad, parentLoader, router } = setupAdminRouter()

    await router.prefetch("/admin/core/users")
    expect(parentLoad).toHaveBeenCalledTimes(1)
    expect(parentLoader).toHaveBeenCalledTimes(1)
    expect(childLoader).toHaveBeenCalledTimes(1)

    await router.navigate("/admin/core/users")
    expect(parentLoader).toHaveBeenCalledTimes(1)
    expect(childLoader).toHaveBeenCalledTimes(1)
    const layout = outlet.firstElementChild as DataElement | null
    expect(layout?.naosRoute?.data).toEqual({ nav: ["users"], team: "core" })
  })
})

describe("data of layouts that stay mounted", () => {
  class AppKeptLayout extends HTMLElement {
    connectedCallback() {
      if (!this.firstElementChild) this.innerHTML = `<section data-naos-router-outlet></section>`
    }
  }
  if (!customElements.get("app-kept-layout")) {
    customElements.define("app-kept-layout", AppKeptLayout)
    customElements.define("app-kept-page", class extends HTMLElement {})
  }

  /** `/shop/:region` > `shelf/:shelf` > `item/:item`, and a page outside. */
  function setup(
    options: { readonly props?: () => Record<string, unknown>; readonly revalidate?: boolean } = {},
  ) {
    document.body.innerHTML = `<main data-outlet></main>`
    const calls: string[] = []
    const server = { version: 0 }
    /** Loaders wait for the promise under their name. */
    const waits: Record<string, Promise<void> | undefined> = {}
    const signals: Record<string, AbortSignal> = {}
    const loader =
      (name: string) =>
      ({ navigation, url }: { navigation: { signal: AbortSignal }; url: URL }) => {
        calls.push(`${name} ${url.pathname}${url.search}`)
        signals[name] = navigation.signal
        const data = { name, version: server.version }
        return waits[name]?.then(() => data) ?? data
      }
    let finishAction: () => void = () => {}
    const outlet = document.querySelector("[data-outlet]")!
    const { history, routerPlatform, dispatchPopState } = setupPlatform()
    const router = createRouter({
      outlet,
      platform: routerPlatform as never,
      routes: [
        { path: "/", tag: "app-kept-page" },
        {
          path: "/shop/:region",
          tag: "app-kept-layout",
          loader: loader("shop"),
          revalidate: options.revalidate,
          props: options.props,
          children: [
            { path: "info", tag: "app-kept-page", loader: loader("info") },
            {
              path: "order",
              tag: "app-kept-page",
              action: async ({ formData }) => {
                await new Promise<void>((resolve) => (finishAction = resolve))
                server.version += 1
                if (formData.get("fails")) throw new Error("out of stock")
                return redirect("/shop/eu/info")
              },
            },
            {
              path: "shelf/:shelf",
              tag: "app-kept-layout",
              loader: loader("shelf"),
              children: [{ path: "item/:item", tag: "app-kept-page", loader: loader("item") }],
            },
          ],
        },
      ],
    } as Parameters<typeof createRouter>[0])
    const loaded = () => calls.splice(0).map((call) => call.split(" ")[0])
    const layout = () => outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
    return {
      calls,
      dispatchPopState,
      finishAction: () => finishAction(),
      history,
      layout,
      loaded,
      router,
      server,
      signals,
      waits,
    }
  }

  it("is kept between their children", async () => {
    const { layout, loaded, router } = setup()
    await router.navigate("/shop/eu/info")
    expect(loaded()).toEqual(["shop", "info"])
    const { data } = layout().naosRoute!

    await router.navigate("/shop/eu/shelf/1/item/1")
    expect(loaded()).toEqual(["shelf", "item"])
    expect(layout().naosRoute!.data).toBe(data)
    expect(layout().naosRoute!.url.pathname).toBe("/shop/eu/shelf/1/item/1")
    await router.navigate("/shop/eu/shelf/1/item/2")
    expect(loaded()).toEqual(["item"])
    // A layout can also be the page, which always loads, and a layout again.
    await router.navigate("/shop/eu/shelf/1")
    expect(loaded()).toEqual(["shelf"])
    await router.navigate("/shop/eu/shelf/1/item/2")
    expect(loaded()).toEqual(["item"])

    // Own params of a level, and everything below it.
    await router.navigate("/shop/eu/shelf/2/item/2")
    expect(loaded()).toEqual(["shelf", "item"])
    await router.navigate("/shop/us/shelf/2/item/2")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
  })

  it("loads again for other search params, the same page, a reload and after leaving", async () => {
    const { loaded, router } = setup()
    await router.navigate("/shop/eu/info")
    loaded()
    await router.navigate("/shop/eu/shelf/1/item/1?sort=price")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    await router.navigate("/shop/eu/shelf/1/item/1?sort=price")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    await router.reload()
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    await router.navigate(new URL("/shop/eu/shelf/1/item/1/?sort=price", document.baseURI))
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    await router.navigate("/")
    await router.navigate("/shop/eu/info")
    expect(loaded()).toEqual(["shop", "info"])
  })

  it("loads again for other search params if the app reuses a URL object", async () => {
    const { loaded, router } = setup()
    const url = new URL("/shop/eu/info?lang=en", document.baseURI)
    await router.navigate(url)
    loaded()
    url.searchParams.set("lang", "de")
    await router.navigate("/shop/eu/shelf/1/item/1?lang=de")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
  })

  it("loads again when a layout is removed before the page mounts", async () => {
    for (const isInTransition of [false, true]) {
      const { layout, loaded, router, server, waits } = setup()
      await router.navigate("/shop/eu/shelf/1/item/1")
      loaded()
      const [shop, shelf] = [layout(), layout().querySelector("app-kept-layout")!]
      const change = () => {
        shelf.remove()
        server.version = 1
      }
      let finish = () => {}
      let transitions = 0
      waits.item = isInTransition ? undefined : new Promise((resolve) => (finish = resolve))
      ;(document as { startViewTransition?: unknown }).startViewTransition = (
        update: () => void,
      ) => {
        transitions += 1
        change()
        update()
        return {}
      }
      const navigation = router.navigate("/shop/eu/shelf/1/item/2", {
        viewTransition: isInTransition,
      })
      if (!isInTransition) {
        await waitForRouterWork()
        change()
        finish()
      }
      const match = await navigation
      delete (document as { startViewTransition?: unknown }).startViewTransition
      expect(transitions).toBe(isInTransition ? 1 : 0)
      expect(match!.data).toEqual({ name: "item", version: 1 })
      expect(loaded()).toEqual(["item", "shop", "shelf", "item"])
      const mounted = layout().querySelector<ReturnType<typeof layout>>("app-kept-layout")!
      expect(layout()).toBe(shop)
      expect(mounted).not.toBe(shelf)
      expect(mounted.naosRoute!.data).toEqual({ name: "shelf", version: 1 })
      expect(shop.naosRoute!.data).toEqual({ name: "shop", version: 1 })
      // From there on it is kept again.
      await router.navigate("/shop/eu/shelf/1/item/3")
      expect(loaded()).toEqual(["item"])
    }
  })

  it("loads again when a callback of a layout removes the one inside", async () => {
    let remove = () => {}
    const { layout, loaded, router, server } = setup({
      props: () => {
        remove()
        return {}
      },
    })
    await router.navigate("/shop/eu/shelf/1/item/1")
    loaded()
    const [shop, shelf] = [layout(), layout().querySelector("app-kept-layout")!]
    remove = () => {
      shelf.remove()
      server.version = 1
    }
    await router.navigate("/shop/eu/shelf/1/item/2")
    expect(loaded()).toEqual(["item", "shop", "shelf", "item"])
    expect(layout()).toBe(shop)
    const mounted = layout().querySelector<ReturnType<typeof layout>>("app-kept-layout")!
    expect(mounted.naosRoute!.data).toEqual({ name: "shelf", version: 1 })
    expect(mounted.querySelector("app-kept-page")).not.toBeNull()
  })

  it("shows the page in a new layout, also if a callback puts the old one back", async () => {
    let restore = () => {}
    const { layout, router } = setup({
      props: () => {
        restore()
        return {}
      },
      revalidate: true,
    })
    await router.navigate("/shop/eu/shelf/1/item/1")
    const shop = layout()
    shop.remove()
    restore = () => document.querySelector("[data-outlet]")!.append(shop)
    await router.navigate("/shop/eu/shelf/1/item/2")
    expect(layout()).not.toBe(shop)
    const page = layout().querySelector<ReturnType<typeof layout>>("app-kept-page")!
    expect(page.naosRoute!.url.pathname).toBe("/shop/eu/shelf/1/item/2")
  })

  it("doesn't load again when a removed layout kept no data", async () => {
    const { layout, loaded, router, waits } = setup({ revalidate: true })
    await router.navigate("/shop/eu/info")
    loaded()
    let finish = () => {}
    waits.item = new Promise((resolve) => (finish = resolve))
    const navigation = router.navigate("/shop/eu/shelf/1/item/1")
    await waitForRouterWork()
    const shop = layout()
    shop.remove()
    finish()
    await navigation
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    expect(layout()).not.toBe(shop)
    expect(layout().querySelector("app-kept-page")).not.toBeNull()
  })

  it("stops a prefetch that a failed navigation took over", async () => {
    const { loaded, router, signals, waits } = setup()
    await router.navigate("/shop/eu/info")
    loaded()
    // Prefetched while the layout is mounted, but it is gone by then.
    let finishItem: (error: unknown) => void = () => {}
    waits.item = new Promise((_, reject) => (finishItem = reject))
    const prefetch = router.prefetch("/shop/eu/shelf/1/item/1")
    await waitForRouterWork()
    expect(loaded()).toEqual(["shelf", "item"])
    const { item } = signals
    item!.addEventListener("abort", () => finishItem(item!.reason))
    document.querySelector("[data-outlet]")!.replaceChildren()
    waits.shop = Promise.reject(new Error("no shop"))
    await expect(router.navigate("/shop/eu/shelf/1/item/1")).rejects.toThrow("no shop")
    expect(loaded()).toEqual(["shop"])
    expect(item!.aborted).toBe(true)
    await expect(prefetch).rejects.toThrow("no shop")
  })

  it("stops prefetching data that a layout keeps by now", async () => {
    const { layout, loaded, router, signals, waits } = setup()
    await router.navigate("/")
    let finishInfo = () => {}
    waits.info = new Promise((resolve) => (finishInfo = resolve))
    const first = router.navigate("/shop/eu/info")
    await waitForRouterWork()
    loaded()
    let failShop = () => {}
    waits.shop = new Promise((_, reject) => (failShop = () => reject(new Error("aborted"))))
    let finishItem = () => {}
    waits.item = new Promise((resolve) => (finishItem = resolve))
    const prefetch = router.prefetch("/shop/eu/shelf/1/item/1")
    await waitForRouterWork()
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    signals.shop!.addEventListener("abort", failShop)
    finishInfo()
    await first
    const navigation = router.navigate("/shop/eu/shelf/1/item/1")
    expect(signals.shop!.aborted).toBe(true)
    expect(signals.item!.aborted).toBe(false)
    finishItem()
    expect((await navigation)!.data).toEqual({ name: "item", version: 0 })
    await expect(prefetch).resolves.toBeUndefined()
    expect(loaded()).toEqual([])
    expect(layout().naosRoute!.data).toEqual({ name: "shop", version: 0 })
  })

  it("lets a page finish loading when an action ends that it replaced", async () => {
    const { finishAction, layout, router, signals, waits } = setup()
    await router.navigate("/shop/eu/order")
    const submission = router.submit("/shop/eu/order", { formData: {}, method: "post" })
    await waitForRouterWork()
    let finishInfo = () => {}
    waits.info = new Promise((resolve) => (finishInfo = resolve))
    const first = router.navigate("/shop/eu/info")
    await waitForRouterWork()
    let finishItem = () => {}
    waits.item = new Promise((resolve) => (finishItem = resolve))
    const prefetch = router.prefetch("/shop/eu/shelf/1/item/1")
    await waitForRouterWork()
    finishInfo()
    await first
    // Takes over the prefetch, whose layout loader it doesn't need any more.
    const navigation = router.navigate("/shop/eu/shelf/1/item/1")
    finishAction()
    await submission
    expect(signals.item!.aborted).toBe(false)
    finishItem()
    expect((await navigation)!.url.pathname).toBe("/shop/eu/shelf/1/item/1")
    expect(layout().naosRoute!.url.pathname).toBe("/shop/eu/shelf/1/item/1")
    await prefetch
  })

  it("loads again when a reload was asked for but didn't finish", async () => {
    const { loaded, router } = setup()
    await router.navigate("/shop/eu/info")
    const reload = router.reload()
    loaded()
    await router.navigate("/shop/eu/shelf/1/item/1")
    expect(await reload).toBeNull()
    expect(loaded()).toEqual(["shop", "shelf", "item"])
  })

  it("loads on every navigation with revalidate", async () => {
    const { loaded, router } = setup({ revalidate: true })
    await router.navigate("/shop/eu/info")
    loaded()
    await router.navigate("/shop/eu/shelf/1/item/1")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    await router.navigate("/shop/eu/shelf/1/item/2")
    expect(loaded()).toEqual(["shop", "item"])
  })

  it("loads again after an action, also one that redirects or fails", async () => {
    const { finishAction, layout, loaded, router } = setup()
    for (const [fails, version] of [
      ["", 1],
      ["yes", 2],
    ] as const) {
      await router.navigate("/shop/eu/order")
      loaded()
      const submission = router.submit("/shop/eu/order", { formData: { fails }, method: "post" })
      await waitForRouterWork()
      finishAction()
      if (fails) {
        await expect(submission).rejects.toThrow("out of stock")
        await router.navigate("/shop/eu/info")
      } else {
        await submission
      }
      expect(loaded()).toEqual(["shop", "info"])
      expect(layout().naosRoute!.data).toEqual({ name: "shop", version })
    }
  })

  it("isn't trusted when it loaded while an action ran", async () => {
    const { finishAction, layout, loaded, router } = setup()
    await router.navigate("/shop/eu/order")
    const submission = router.submit("/shop/eu/order", { formData: {}, method: "post" })
    await waitForRouterWork()
    loaded()
    // Replaces the submission, whose action still changes the data later.
    await router.navigate("/shop/eu/info")
    expect(loaded()).toEqual(["shop", "info"])
    finishAction()
    await submission
    await router.navigate("/shop/eu/shelf/1/item/1")
    expect(loaded()).toEqual(["shop", "shelf", "item"])
    expect(layout().naosRoute!.data).toEqual({ name: "shop", version: 1 })
  })

  it("isn't prefetched while they are mounted, but loads if they are gone by then", async () => {
    const { layout, loaded, router, server } = setup()
    await router.navigate("/shop/eu/info")
    loaded()
    await router.prefetch("/shop/eu/shelf/1/item/1")
    expect(loaded()).toEqual(["shelf", "item"])
    await router.navigate("/shop/eu/shelf/1/item/1")
    expect(loaded()).toEqual([])
    expect(layout().naosRoute!.data).toEqual({ name: "shop", version: 0 })

    await router.prefetch("/shop/eu/info")
    expect(loaded()).toEqual(["info"])
    await router.navigate("/")
    server.version = 1
    const match = await router.navigate("/shop/eu/info")
    expect(loaded()).toEqual(["shop"])
    expect(layout().naosRoute!.data).toEqual({ name: "shop", version: 1 })
    expect(match!.data).toEqual({ name: "info", version: 0 })
  })
})

describe("prefetch and actions", () => {
  it("drops prefetched loader data once an action ran", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppCartLayout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-naos-router-outlet]")) {
          this.innerHTML = `<section data-naos-router-outlet></section>`
        }
      }
    }
    class AppCartPage extends HTMLElement {}
    if (!customElements.get("app-cart-layout"))
      customElements.define("app-cart-layout", AppCartLayout)
    if (!customElements.get("app-cart-page")) customElements.define("app-cart-page", AppCartPage)
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let count = 0
    const router = createRouter({
      outlet,
      routes: [
        {
          path: "/cart",
          tag: "app-cart-layout",
          loader: () => ({ count }),
          children: [
            { path: "summary", tag: "app-cart-page" },
            {
              path: "edit",
              tag: "app-cart-page",
              action: () => {
                count += 1
                return { saved: true }
              },
            },
          ],
        },
      ],
    })

    await router.prefetch("/cart/summary")
    await router.navigate("/cart/edit")
    await router.submit("/cart/edit", { formData: {}, method: "post" })
    const layout = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
    expect(layout.naosRoute?.data).toEqual({ count: 1 })

    await router.navigate("/cart/summary")
    expect(outlet.firstElementChild).toBe(layout)
    expect(layout.naosRoute?.data).toEqual({ count: 1 })
  })
})

describe("same-page hash navigation", () => {
  it("keeps the route mounted when popstate only changes the hash", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppHashPage extends HTMLElement {}
    class AppHashOther extends HTMLElement {}
    if (!customElements.get("app-hash-page")) customElements.define("app-hash-page", AppHashPage)
    if (!customElements.get("app-hash-other")) customElements.define("app-hash-other", AppHashOther)

    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform("https://naos.test/page")
    const loader = vi.fn(() => ({ ready: true }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/page", tag: "app-hash-page", loader },
        { path: "/other", tag: "app-hash-other" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    await waitForRouterWork()
    const mounted = outlet.firstElementChild
    expect(mounted?.tagName.toLowerCase()).toBe("app-hash-page")
    const scrollCalls = platform.scrollToCalls.length
    const commits = vi.fn()
    router.addEventListener("naos:navigationstart", commits)

    // A native fragment navigation pushes an entry without router state and
    // fires popstate.
    platform.history.pushState(null, "", "https://naos.test/page#install")
    platform.dispatchPopState()
    await waitForRouterWork()

    expect(loader).toHaveBeenCalledTimes(1)
    expect(outlet.firstElementChild).toBe(mounted)
    expect(platform.scrollToCalls).toHaveLength(scrollCalls)
    expect(commits).not.toHaveBeenCalled()
    expect(router.currentMatch?.url.hash).toBe("#install")
    expect((mounted as HTMLElement & { naosRoute?: NaosRouteMatch }).naosRoute?.url.hash).toBe(
      "#install",
    )

    // Going back to the hash-less entry is still the same page.
    platform.history.back()
    await waitForRouterWork()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(outlet.firstElementChild).toBe(mounted)
    expect(router.currentMatch?.url.hash).toBe("")

    // A traversal that changes the path still runs a full navigation.
    await router.navigate("/other")
    platform.history.back()
    await waitForRouterWork()
    await waitForRouterWork()
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-hash-page")
    expect(loader).toHaveBeenCalledTimes(2)

    router.stop()
  })
})

describe("same-page hash navigation edge cases", () => {
  it("lets empty fragment links use native navigation", () => {
    document.body.innerHTML = `
      <section data-root>
        <a href="#" data-top>Top</a>
        <main data-outlet></main>
      </section>
    `
    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const anchor = document.querySelector("[data-top]")
    if (!outlet || !linkRoot || !anchor) throw new Error("Missing empty-hash setup.")

    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "*", tag: "app-hash-home" }] as const),
    })
    router.start()
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    anchor.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    router.stop()
  })

  it("aborts a pending navigation when a fragment navigation supersedes it", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppHashSlow extends HTMLElement {}
    if (!customElements.get("app-hash-slow")) customElements.define("app-hash-slow", AppHashSlow)
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const platform = setupPlatform("https://naos.test/page")
    let release: () => void = () => {}
    const slowLoader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve("slow")
        }),
    )
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/page", tag: "app-hash-page" },
        { path: "/slow", tag: "app-hash-slow", loader: slowLoader },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await waitForRouterWork()
    const mounted = outlet.firstElementChild
    const aborted = vi.fn()
    router.addEventListener("naos:navigationabort", aborted)

    const pending = router.navigate("/slow")
    await waitForRouterWork()
    expect(slowLoader).toHaveBeenCalledTimes(1)

    platform.history.pushState(null, "", "https://naos.test/page#later")
    platform.dispatchPopState()
    release()

    await expect(pending).resolves.toBeNull()
    expect(
      aborted.mock.calls.map(([event]) => String((event as CustomEvent).detail.navigation.url)),
    ).toContain("https://naos.test/slow")
    expect(outlet.firstElementChild).toBe(mounted)
    expect(platform.location.href).toBe("https://naos.test/page#later")
    router.stop()
  })
})

describe("superseded navigations", () => {
  it("skips scroll and focus restoration when a fragment navigation supersedes a view transition", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppVtPage extends HTMLElement {}
    if (!customElements.get("app-vt-page")) customElements.define("app-vt-page", AppVtPage)
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let finish: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => {
      callback()
      return { finished: new Promise((resolve) => (finish = () => resolve(undefined))) }
    }

    const platform = setupPlatform("https://naos.test/page")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/page", tag: "app-vt-page" },
        { path: "/next", tag: "app-vt-page" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await waitForRouterWork()

      const pending = router.navigate("/next", { viewTransition: true })
      await waitForRouterWork()
      expect(platform.location.href).toBe("https://naos.test/next")
      const scrollCalls = platform.scrollToCalls.length

      platform.history.pushState(null, "", "https://naos.test/next#install")
      platform.dispatchPopState()
      finish()
      await pending

      expect(platform.scrollToCalls).toHaveLength(scrollCalls)
      expect(router.currentMatch?.url.hash).toBe("#install")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("keeps a mounted navigation's signal live when a fragment changes during its view transition", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppVtLive extends HTMLElement {}
    if (!customElements.get("app-vt-live")) customElements.define("app-vt-live", AppVtLive)
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let finish: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => {
      callback()
      return { finished: new Promise((resolve) => (finish = () => resolve(undefined))) }
    }

    const platform = setupPlatform("https://naos.test/page")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/page", tag: "app-vt-page" },
        { path: "/next", tag: "app-vt-live" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
      const events: string[] = []
      router.addEventListener("naos:navigationcommit", () => events.push("commit"))
      router.addEventListener("naos:navigationabort", () => events.push("abort"))

      const pending = router.navigate("/next", { viewTransition: true })
      await vi.waitFor(() => expect(events).toEqual(["commit"]))
      const mounted = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
      expect(mounted.tagName.toLowerCase()).toBe("app-vt-live")

      platform.history.pushState(null, "", "https://naos.test/next#install")
      platform.dispatchPopState()
      finish()
      await expect(pending).resolves.not.toBeNull()

      expect(events).toEqual(["commit"])
      expect(outlet.firstElementChild).toBe(mounted)
      expect(mounted.naosRoute?.navigation.signal.aborted).toBe(false)
      expect(mounted.naosRoute?.url.hash).toBe("#install")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("leaves no history entry for a navigation skipped by its view transition", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let runUpdate: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => ({
      finished: new Promise((resolve) => {
        runUpdate = () => {
          callback()
          resolve(undefined)
        }
      }),
    })

    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-vt-page" },
        { path: "/a", tag: "app-vt-page" },
        { path: "/denied", tag: "app-vt-page", canEnter: () => false },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await waitForRouterWork()
      const mounted = outlet.firstElementChild

      const pending = router.navigate("/a", { viewTransition: true })
      await vi.waitFor(() => expect(router.activeViewTransition).not.toBeNull())
      await expect(router.navigate("/denied")).resolves.toBeNull()
      runUpdate()
      await expect(pending).resolves.toBeNull()

      expect(outlet.firstElementChild).toBe(mounted)
      expect(router.currentMatch?.url.pathname).toBe("/home")
      expect(platform.location.href).toBe("https://naos.test/home")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("reports a history failure inside a view transition as a navigation error", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    // Like browsers, errors from the update callback only reject the
    // transition's promises, which the router does not rethrow.
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => {
      try {
        callback()
        return { finished: Promise.resolve() }
      } catch (error) {
        return { finished: Promise.reject(error) }
      }
    }

    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-vt-page" },
        { path: "/next", tag: "app-vt-live" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
      const mounted = outlet.firstElementChild
      const errors = vi.fn()
      router.addEventListener("naos:navigationerror", errors)
      platform.history.pushState = () => {
        throw new Error("history blocked")
      }

      await expect(router.navigate("/next", { viewTransition: true })).rejects.toThrow(
        "history blocked",
      )
      expect(errors).toHaveBeenCalledTimes(1)
      expect(outlet.firstElementChild).toBe(mounted)
      expect(router.currentMatch?.url.pathname).toBe("/home")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("does not leave unhandled rejections when an intercepted link or form fails in a view transition", async () => {
    document.body.innerHTML = `<a href="https://naos.test/next" data-naos-view-transition>Next</a><form data-naos-action data-naos-view-transition action="https://naos.test/save" method="post"><button>Save</button></form><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const link = document.querySelector("a")
    const form = document.querySelector("form")
    if (!outlet || !link || !form) throw new Error("Missing test setup.")

    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => {
      try {
        callback()
        return { finished: Promise.resolve() }
      } catch (error) {
        return { finished: Promise.reject(error) }
      }
    }

    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-vt-page" },
        { path: "/next", tag: "app-vt-live" },
        { path: "/save", tag: "app-vt-saved", action: () => ({ saved: true }) },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
      const errors = vi.fn()
      router.addEventListener("naos:navigationerror", errors)
      platform.history.pushState = () => {
        throw new Error("history blocked")
      }

      link.click()
      await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1))
      form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(2))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
      expect(router.currentMatch?.url.pathname).toBe("/home")
    } finally {
      process.off("unhandledRejection", unhandled)
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("reports error-route failures of intercepted links instead of swallowing them", async () => {
    document.body.innerHTML = `<a id="plain" href="https://naos.test/plain">Plain</a><a id="broken" href="https://naos.test/broken">Broken</a><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const plainLink = document.querySelector<HTMLAnchorElement>("#plain")
    const brokenLink = document.querySelector<HTMLAnchorElement>("#broken")
    if (!outlet || !plainLink || !brokenLink) throw new Error("Missing test setup.")

    const reported = vi.fn()
    const globals = globalThis as { reportError?: (error: unknown) => void }
    const originalReportError = globals.reportError
    globals.reportError = reported
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    const loaderError = new Error("loader failed")
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-vt-page" },
        { path: "/plain", tag: "app-vt-page" },
        {
          path: "/broken",
          tag: "app-vt-live",
          loader: () => {
            throw loaderError
          },
        },
      ] as const),
      error: { tag: "app-vt-saved" },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
      const errors = vi.fn()
      router.addEventListener("naos:navigationerror", errors)
      const historyError = new Error("history blocked")
      platform.history.pushState = () => {
        throw historyError
      }

      // The same history error instance fails both the navigation (surfaced as
      // navigationerror) and its error route (reported); a later navigation
      // reusing that instance for its error route must still be reported.
      plainLink.click()
      await vi.waitFor(() => expect(reported).toHaveBeenCalledTimes(1))
      expect(errors).toHaveBeenCalledTimes(1)
      brokenLink.click()
      await vi.waitFor(() => expect(reported).toHaveBeenCalledTimes(2))
      expect(reported.mock.calls).toEqual([[historyError], [historyError]])
      expect(errors).toHaveBeenCalledTimes(2)
      const [errorEvent] = errors.mock.calls[1] as [CustomEvent<{ error: unknown }>]
      expect(errorEvent.detail.error).toBe(loaderError)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off("unhandledRejection", unhandled)
      if (originalReportError) globals.reportError = originalReportError
      else delete globals.reportError
      router.stop()
    }
  })

  it("does not commit a navigation aborted before its view transition callback runs", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let runUpdate: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => ({
      finished: new Promise((resolve) => {
        runUpdate = () => {
          callback()
          resolve(undefined)
        }
      }),
    })

    const platform = setupPlatform("https://naos.test/page")
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/page", tag: "app-vt-page" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await waitForRouterWork()
      const mounted = outlet.firstElementChild
      const commits = vi.fn()
      router.addEventListener("naos:navigationcommit", commits)

      const pending = router.reload({ viewTransition: true })
      await waitForRouterWork()
      platform.history.pushState(null, "", "https://naos.test/page#later")
      platform.dispatchPopState()
      runUpdate()
      await expect(pending).resolves.toBeNull()

      expect(commits).not.toHaveBeenCalled()
      expect(outlet.firstElementChild).toBe(mounted)
      expect(router.currentMatch?.url.hash).toBe("#later")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("does not report an action superseded before its view transition callback runs", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let runUpdate: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    transitionDocument.startViewTransition = (callback) => ({
      finished: new Promise((resolve) => {
        runUpdate = () => {
          callback()
          resolve(undefined)
        }
      }),
    })

    const platform = setupPlatform("https://naos.test/page")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/page", tag: "app-vt-page", action: () => ({ saved: true }) },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await waitForRouterWork()
      const actionCommits = vi.fn()
      router.addEventListener("naos:actioncommit", actionCommits)

      const pending = router.submit("/page", {
        formData: {},
        method: "post",
        viewTransition: true,
      })
      await vi.waitFor(() => expect(router.activeViewTransition).not.toBeNull())
      platform.history.pushState(null, "", "https://naos.test/page#later")
      platform.dispatchPopState()
      runUpdate()

      await expect(pending).resolves.toBeNull()
      expect(actionCommits).not.toHaveBeenCalled()
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("settles every level's module load when one throws synchronously", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppSyncError extends HTMLElement {}
    if (!customElements.get("app-sync-error")) customElements.define("app-sync-error", AppSyncError)
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", onUnhandled)
    try {
      const router = createRouter({
        error: { tag: "app-sync-error" },
        outlet,
        routes: [
          {
            path: "/broken",
            tag: "app-sync-parent",
            load: () => Promise.reject(new Error("parent module failed")),
            children: [
              {
                path: "child",
                tag: "app-sync-child",
                load() {
                  throw new Error("child module failed")
                },
              },
            ],
          },
        ],
      })

      await router.navigate("/broken/child")
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-sync-error")
      expect(unhandled).toEqual([])
    } finally {
      process.off("unhandledRejection", onUnhandled)
    }
  })
})

describe("shadow DOM links and forms", () => {
  // Browsers retarget events leaving a shadow tree to its host; happy-dom
  // keeps the inner target, so tests mimic the browser to reach the fix.
  function retargetToHost<E extends Event>(event: E, host: Element): E {
    Object.defineProperty(event, "target", { get: () => host })
    return event
  }

  function defineShadowHost(tag: string, html: string) {
    if (customElements.get(tag)) return
    customElements.define(
      tag,
      class extends HTMLElement {
        constructor() {
          super()
          this.attachShadow({ mode: "open" }).innerHTML = html
        }
      },
    )
  }

  it("intercepts links inside open shadow roots and marks them active", async () => {
    defineShadowHost("app-shadow-nav", `<nav><a href="/items/7" data-item>Item 7</a></nav>`)
    document.body.innerHTML = `<app-shadow-nav></app-shadow-nav><main data-outlet></main>`
    class AppShadowItem extends HTMLElement {}
    if (!customElements.get("app-shadow-item"))
      customElements.define("app-shadow-item", AppShadowItem)

    const outlet = document.querySelector("[data-outlet]")
    const anchor = document
      .querySelector("app-shadow-nav")
      ?.shadowRoot?.querySelector<HTMLAnchorElement>("[data-item]")
    if (!outlet || !anchor) throw new Error("Missing shadow link setup.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-item" }] as const),
    })
    router.start()
    try {
      const committed = new Promise<void>((resolve) => {
        router.addEventListener("naos:navigationcommit", () => resolve(), { once: true })
      })
      const event = retargetToHost(
        new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }),
        document.querySelector("app-shadow-nav")!,
      )
      anchor.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      await committed
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-shadow-item")
      expect(anchor.getAttribute("aria-current")).toBe("page")
    } finally {
      router.stop()
    }
  })

  it("intercepts links inside an element with a host property of its own", async () => {
    document.body.innerHTML = `<div data-odd><a href="/items/7">Item 7</a></div><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const odd = document.querySelector("[data-odd]")
    if (!outlet || !odd) throw new Error("Missing host property setup.")
    Object.defineProperty(odd, "host", {
      get() {
        throw new Error("Not connected.")
      },
    })
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-item" }] as const),
    })
    router.start()
    try {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true })
      odd.firstElementChild!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await waitForRouterWork()
    } finally {
      router.stop()
    }
  })

  it("prefetches from hover on links inside open shadow roots", async () => {
    defineShadowHost(
      "app-shadow-prefetch",
      `<a href="/items/3" data-naos-prefetch="hover">Item 3</a>`,
    )
    document.body.innerHTML = `<app-shadow-prefetch></app-shadow-prefetch><main data-outlet></main>`
    class AppShadowPrefetched extends HTMLElement {}
    if (!customElements.get("app-shadow-prefetched"))
      customElements.define("app-shadow-prefetched", AppShadowPrefetched)

    const outlet = document.querySelector("[data-outlet]")
    const anchor = document.querySelector("app-shadow-prefetch")?.shadowRoot?.querySelector("a")
    if (!outlet || !anchor) throw new Error("Missing shadow prefetch setup.")

    const loader = vi.fn(({ params }: { params: { id?: string } }) => ({ id: params.id }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-prefetched", loader }] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      loader.mockClear()
      vi.useFakeTimers()
      anchor.dispatchEvent(
        retargetToHost(
          new Event("pointerover", { bubbles: true, composed: true }),
          document.querySelector("app-shadow-prefetch")!,
        ),
      )
      await restOnLink()
      expect(loader).toHaveBeenCalledTimes(1)
      expect(loader.mock.calls[0]?.[0].params.id).toBe("3")
    } finally {
      vi.useRealTimers()
      router.stop()
    }
  })

  it("observes viewport-prefetch links inside open shadow roots", () => {
    const observed: Element[] = []
    class FakeIntersectionObserver {
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
    try {
      defineShadowHost(
        "app-shadow-viewport",
        `<a href="/items/5" data-naos-prefetch="viewport">Item 5</a>`,
      )
      document.body.innerHTML = `<app-shadow-viewport></app-shadow-viewport><main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      const anchor = document.querySelector("app-shadow-viewport")?.shadowRoot?.querySelector("a")
      if (!outlet || !anchor) throw new Error("Missing shadow viewport setup.")

      const router = createRouter({
        outlet,
        routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-item" }] as const),
      })
      router.start()
      expect(observed).toContain(anchor)
      router.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("intercepts data action forms inside open shadow roots", async () => {
    defineShadowHost(
      "app-shadow-form",
      `<form data-naos-action action="/save" method="post">
        <input name="note" value="from shadow">
        <button>Save</button>
      </form>`,
    )
    document.body.innerHTML = `<app-shadow-form></app-shadow-form><main data-outlet></main>`
    class AppShadowSaved extends HTMLElement {}
    if (!customElements.get("app-shadow-saved"))
      customElements.define("app-shadow-saved", AppShadowSaved)

    const outlet = document.querySelector("[data-outlet]")
    const shadowRoot = document.querySelector("app-shadow-form")?.shadowRoot
    const form = shadowRoot?.querySelector("form")
    const button = shadowRoot?.querySelector("button")
    if (!outlet || !form || !button) throw new Error("Missing shadow form setup.")

    const action = vi.fn(({ formData }: NaosActionArgs) => ({
      note: String(formData.get("note") ?? ""),
    }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/save", tag: "app-shadow-saved", action }] as const),
    })
    router.start()
    try {
      // The composed focus/click that precedes a real submission reaches the
      // link root and lets the router listen on the component's shadow root.
      button.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }))
      const event = new SubmitEvent("submit", {
        bubbles: true,
        cancelable: true,
        submitter: button,
      })
      form.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
      expect(action.mock.calls[0]?.[0].formData.get("note")).toBe("from shadow")
    } finally {
      router.stop()
    }
  })

  it("intercepts action forms in a mounted route component's shadow root", async () => {
    defineShadowHost(
      "app-shadow-route-form",
      `<form data-naos-action action="/route-save" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const action = vi.fn(() => ({ saved: true }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/route-save", tag: "app-shadow-route-form", action },
      ] as const),
    })
    router.start()
    try {
      await router.navigate("/route-save")
      const form = outlet.querySelector("app-shadow-route-form")?.shadowRoot?.querySelector("form")
      if (!form) throw new Error("Missing mounted shadow form.")

      const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    } finally {
      router.stop()
    }
  })

  it("prefetches when the pointer or focus moves between links of one shadow root", async () => {
    defineShadowHost(
      "app-shadow-siblings",
      `<a href="/items/11" data-naos-prefetch="hover">11</a>
       <a href="/items/12" data-naos-prefetch="hover">12</a>
       <a href="/items/13" data-naos-prefetch="focus">13</a>`,
    )
    document.body.innerHTML = `<app-shadow-siblings></app-shadow-siblings><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const host = document.querySelector("app-shadow-siblings")
    const [first, second, third] = [...(host?.shadowRoot?.querySelectorAll("a") ?? [])]
    if (!outlet || !host || !first || !second || !third) throw new Error("Missing sibling setup.")

    const loader = vi.fn(({ params }: { params: { id?: string } }) => ({ id: params.id }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-prefetched", loader }] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      loader.mockClear()
      vi.useFakeTimers()
      // Entering the component crosses the shadow boundary...
      first.dispatchEvent(
        retargetToHost(new Event("pointerover", { bubbles: true, composed: true }), host),
      )
      await restOnLink()
      // ...but moving to a sibling link stops at the shadow root in browsers
      // (target and relatedTarget retarget to the same host).
      second.dispatchEvent(new Event("pointerover", { bubbles: true, composed: false }))
      third.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: false }))
      await restOnLink()

      expect(
        loader.mock.calls.map(([args]) => (args as { params: { id?: string } }).params.id),
      ).toEqual(["11", "12", "13"])
    } finally {
      vi.useRealTimers()
      router.stop()
    }
  })

  it("ignores shadow root forms whose host left the link root", async () => {
    defineShadowHost(
      "app-shadow-moved",
      `<form data-naos-action action="/moved" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `
      <section data-root><app-shadow-moved></app-shadow-moved><main data-outlet></main></section>
      <aside data-elsewhere></aside>
    `
    const linkRoot = document.querySelector("[data-root]")
    const elsewhere = document.querySelector("[data-elsewhere]")
    const outlet = document.querySelector("[data-outlet]")
    const host = document.querySelector("app-shadow-moved")
    const form = host?.shadowRoot?.querySelector("form")
    const button = host?.shadowRoot?.querySelector("button")
    if (!linkRoot || !elsewhere || !outlet || !host || !form || !button)
      throw new Error("Missing moved-host setup.")

    const action = vi.fn(() => ({ saved: true }))
    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([{ path: "/moved", tag: "app-shadow-saved", action }] as const),
    })
    router.start()
    try {
      button.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }))
      elsewhere.append(host)

      const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(action).not.toHaveBeenCalled()
    } finally {
      router.stop()
    }
  })

  function stubIntersectionObserver() {
    const observed: Element[] = []
    let intersect: (targets: Element[]) => void = () => {}
    class FakeIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        intersect = (targets) =>
          callback(
            targets.map(
              (target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry,
            ),
            this as unknown as IntersectionObserver,
          )
      }
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
    return { intersect: (targets: Element[]) => intersect(targets), observed }
  }

  it("skips viewport prefetch for shadow links whose host left the link root", async () => {
    const io = stubIntersectionObserver()
    try {
      defineShadowHost(
        "app-shadow-viewport-moved",
        `<a href="/items/21" data-naos-prefetch="viewport">21</a>`,
      )
      document.body.innerHTML = `
        <section data-root><app-shadow-viewport-moved></app-shadow-viewport-moved><main data-outlet></main></section>
        <aside data-elsewhere></aside>
      `
      const linkRoot = document.querySelector("[data-root]")
      const elsewhere = document.querySelector("[data-elsewhere]")
      const outlet = document.querySelector("[data-outlet]")
      const host = document.querySelector("app-shadow-viewport-moved")
      const anchor = host?.shadowRoot?.querySelector("a")
      if (!linkRoot || !elsewhere || !outlet || !host || !anchor)
        throw new Error("Missing moved viewport setup.")

      const loader = vi.fn(() => ({ ready: true }))
      const router = createRouter({
        linkRoot,
        outlet,
        routes: defineRoutes([{ path: "/items/:id", tag: "app-shadow-item", loader }] as const),
      })
      router.start()
      await waitForRouterWork()
      loader.mockClear()
      expect(io.observed).toContain(anchor)

      elsewhere.append(host)
      io.intersect([anchor])
      await waitForRouterWork()
      expect(loader).not.toHaveBeenCalled()
      router.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("observes viewport links in shadow roots attached after startup", async () => {
    const io = stubIntersectionObserver()
    try {
      document.body.innerHTML = `<app-shadow-late></app-shadow-late><main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      const host = document.querySelector("app-shadow-late")
      if (!outlet || !host) throw new Error("Missing late shadow setup.")

      const router = createRouter({
        outlet,
        routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
      })
      router.start()
      await waitForRouterWork()

      // A lazily defined element upgrades in place: its shadow root appears
      // without any child-list mutation the router could see.
      defineShadowHost(
        "app-shadow-late",
        `<a href="/items/31" data-naos-prefetch="viewport">31</a>`,
      )
      const anchor = host.shadowRoot?.querySelector("a")
      if (!anchor) throw new Error("Element did not upgrade.")
      expect(io.observed).not.toContain(anchor)

      await router.navigate("/somewhere")
      expect(io.observed).toContain(anchor)
      router.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("intercepts forms in shadow hosts inserted after a commit without prior interaction", async () => {
    defineShadowHost(
      "app-shadow-inserted",
      `<form data-naos-action action="/inserted" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const action = vi.fn(() => ({ saved: true }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/inserted", tag: "app-shadow-saved", action },
        { path: "*", tag: "app-shadow-item" },
      ] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      const host = document.createElement("app-shadow-inserted")
      document.body.append(host)
      // Let the mutation observer deliver the insertion.
      await new Promise((resolve) => setTimeout(resolve, 0))

      const form = host.shadowRoot?.querySelector("form")
      if (!form) throw new Error("Missing inserted form.")
      const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    } finally {
      router.stop()
    }
  })

  it("does not observe a shadow root's viewport links again on every commit", async () => {
    const io = stubIntersectionObserver()
    try {
      defineShadowHost(
        "app-shadow-viewport-once",
        `<a href="/items/41" data-naos-prefetch="viewport">41</a>`,
      )
      document.body.innerHTML = `<app-shadow-viewport-once></app-shadow-viewport-once><main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      const anchor = document
        .querySelector("app-shadow-viewport-once")
        ?.shadowRoot?.querySelector("a")
      if (!outlet || !anchor) throw new Error("Missing viewport-once setup.")

      const router = createRouter({
        outlet,
        routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
      })
      router.start()
      await waitForRouterWork()
      await router.navigate("/one")
      await router.navigate("/two")

      expect(io.observed.filter((target) => target === anchor)).toHaveLength(1)
      router.stop()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stops listening on shadow roots whose host was removed, without waiting for a commit", async () => {
    defineShadowHost("app-shadow-removed", `<a href="/items/1">1</a>`)
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    // Router listener registrations per shadow root, minus removals.
    const registered = new Map<EventTarget, Set<string>>()
    const add = vi.spyOn(ShadowRoot.prototype, "addEventListener").mockImplementation(function (
      this: ShadowRoot,
      type: string,
    ) {
      const types = registered.get(this) ?? new Set<string>()
      types.add(type)
      registered.set(this, types)
    })
    const remove = vi
      .spyOn(ShadowRoot.prototype, "removeEventListener")
      .mockImplementation(function (this: ShadowRoot, type: string) {
        registered.get(this)?.delete(type)
      })
    const listenerCount = () => [...registered.values()].reduce((sum, types) => sum + types.size, 0)

    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      const hosts = Array.from({ length: 100 }, () => document.createElement("app-shadow-removed"))
      document.body.append(...hosts)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(listenerCount()).toBe(300)

      for (const host of hosts) host.remove()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(listenerCount()).toBe(0)
    } finally {
      router.stop()
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it("watches all components with one observer", async () => {
    // It reports changes in many components in one callback, and each callback
    // looks for removed hosts once. An observer per component would do so for
    // every one of them. (happy-dom calls back once per target, browsers don't.)
    let observers = 0
    vi.stubGlobal(
      "MutationObserver",
      class extends MutationObserver {
        constructor(callback: MutationCallback) {
          super(callback)
          observers += 1
        }
      },
    )
    defineShadowHost("app-shadow-changing", `<div><b>1</b></div>`)
    document.body.innerHTML = `<app-shadow-changing></app-shadow-changing><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      for (let index = 0; index < 10; index += 1) {
        document.body.append(document.createElement("app-shadow-changing"))
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(observers).toBe(1)
    } finally {
      router.stop()
      vi.unstubAllGlobals()
    }
  })

  it("ignores a component that is gone again before the observer reports", async () => {
    document.body.innerHTML = `<div data-host></div><div data-new></div><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const host = document.querySelector("[data-host]")
    if (!outlet || !host) throw new Error("Missing short-lived component setup.")
    const root = host.attachShadow({ mode: "open" })
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      const [gone, moved] = [document.createElement("div"), document.createElement("div")]
      const listeners = [gone, moved].map((element) =>
        vi.spyOn(element.attachShadow({ mode: "open" }), "addEventListener"),
      )
      root.append(gone, moved)
      gone.remove()
      // The router doesn't know this shadow root yet, only the component that moves there.
      document.querySelector("[data-new]")!.attachShadow({ mode: "open" }).append(moved)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(listeners[0]).not.toHaveBeenCalled()
      expect(listeners[1]).toHaveBeenCalledWith("submit", expect.any(Function))
    } finally {
      router.stop()
    }
  })

  describe("next to an odd element", () => {
    const formWithFields = (...names: string[]) => {
      const form = document.createElement("form")
      for (const name of names) {
        const field = document.createElement("input")
        field.name = name
        form.append(field)
        // happy-dom has no properties for the fields. In browsers they win.
        Object.defineProperty(form, name, { value: field })
      }
      return form
    }
    const elementThatThrows = (name: string) =>
      Object.defineProperty(document.createElement("div"), name, {
        get() {
          throw new Error(`No ${name}.`)
        },
      })

    it.each([
      ["a form with a field named matches", () => formWithFields("matches")],
      ["a form with a field named getRootNode", () => formWithFields("getRootNode")],
      ["a form with a field named shadowRoot", () => formWithFields("shadowRoot")],
      [
        "a form with fields named ownerDocument and querySelectorAll",
        () => formWithFields("ownerDocument", "querySelectorAll"),
      ],
      ["an element with a shadowRoot that throws", () => elementThatThrows("shadowRoot")],
    ])("finds components in and after %s", async (_, createOdd) => {
      const listeners = await listenersAfterAdding(() => {
        const odd = createOdd()
        const inner = odd.appendChild(document.createElement("div"))
        return { added: odd, hosts: [inner] }
      })
      for (const listen of listeners) {
        expect(listen).toHaveBeenCalledWith("submit", expect.any(Function))
      }
    })

    it("reports an element it can't look into, and goes on with the others", async () => {
      const report = vi.fn()
      vi.stubGlobal("reportError", report)
      const [listen] = await listenersAfterAdding(() => ({
        added: elementThatThrows("firstElementChild"),
        hosts: [],
      }))
      expect(report).toHaveBeenCalledWith(new Error("No firstElementChild."))
      expect(listen).toHaveBeenCalledWith("submit", expect.any(Function))
    })

    /** Adds an element and a component after it, and spies on their shadow roots. */
    async function listenersAfterAdding(create: () => { added: Element; hosts: Element[] }) {
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          observe() {}
          disconnect() {}
        },
      )
      document.body.innerHTML = `<div data-host></div><main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      const host = document.querySelector("[data-host]")
      if (!outlet || !host) throw new Error("Missing odd element setup.")
      const root = host.attachShadow({ mode: "open" })
      const router = createRouter({
        outlet,
        routes: defineRoutes([{ path: "*", tag: "app-shadow-item" }] as const),
      })
      router.start()
      try {
        await waitForRouterWork()
        const { added, hosts } = create()
        const component = document.createElement("div")
        const listeners = [...hosts, component].map((element) =>
          vi.spyOn(element.attachShadow({ mode: "open" }), "addEventListener"),
        )
        root.append(added, component)
        await new Promise((resolve) => setTimeout(resolve, 0))
        return listeners
      } finally {
        router.stop()
        vi.unstubAllGlobals()
      }
    }
  })

  it("keeps listening on a host that is taken out and put back before the observers report", async () => {
    defineShadowHost(
      "app-shadow-moved",
      `<form data-naos-action action="/moved" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `<span></span><app-shadow-moved></app-shadow-moved><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const host = document.querySelector("app-shadow-moved")
    const form = host?.shadowRoot?.querySelector("form")
    if (!outlet || !host || !form) throw new Error("Missing moved-host setup.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/moved", tag: "app-shadow-saved", action: () => ({ saved: true }) },
        { path: "*", tag: "app-shadow-item" },
      ] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      const submitted = new Promise<boolean>((resolve) => {
        // The unrelated removal reports first. Then the host leaves for one microtask.
        document.querySelector("span")!.remove()
        queueMicrotask(() => {
          queueMicrotask(() => {
            outlet.before(host)
            const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
            form.dispatchEvent(event)
            resolve(event.defaultPrevented)
          })
          host.remove()
        })
      })
      expect(await submitted).toBe(true)
    } finally {
      router.stop()
    }
  })

  it("keeps shadow root listeners while a scoped link root is detached for a moment", async () => {
    defineShadowHost(
      "app-shadow-detached-root",
      `<form data-naos-action action="/detached" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `<div data-root><span data-sibling></span><app-shadow-detached-root></app-shadow-detached-root></div><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const linkRoot = document.querySelector("[data-root]")
    const form = document
      .querySelector("app-shadow-detached-root")
      ?.shadowRoot?.querySelector("form")
    if (!outlet || !linkRoot || !form) throw new Error("Missing detached-root setup.")

    const action = vi.fn(() => ({ saved: true }))
    const router = createRouter({
      linkRoot,
      outlet,
      routes: defineRoutes([
        { path: "/detached", tag: "app-shadow-saved", action },
        { path: "*", tag: "app-shadow-item" },
      ] as const),
    })
    router.start()
    try {
      await waitForRouterWork()
      linkRoot.remove()
      linkRoot.querySelector("[data-sibling]")?.remove()
      await new Promise((resolve) => setTimeout(resolve, 0))
      document.body.prepend(linkRoot)
      await new Promise((resolve) => setTimeout(resolve, 0))

      const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    } finally {
      router.stop()
    }
  })

  it("stops handling shadow root forms after the router stops", () => {
    defineShadowHost(
      "app-shadow-stopped",
      `<form data-naos-action action="/stopped" method="post"><button>Save</button></form>`,
    )
    document.body.innerHTML = `<app-shadow-stopped></app-shadow-stopped><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    const shadowRoot = document.querySelector("app-shadow-stopped")?.shadowRoot
    const form = shadowRoot?.querySelector("form")
    const button = shadowRoot?.querySelector("button")
    if (!outlet || !form || !button) throw new Error("Missing stopped form setup.")

    const action = vi.fn(() => ({ saved: true }))
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/stopped", tag: "app-shadow-saved", action }] as const),
    })
    router.start()
    button.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }))
    router.stop()

    const event = new SubmitEvent("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(action).not.toHaveBeenCalled()
  })
})

describe("typed route params", () => {
  it("threads typed path params through loaders, actions, and matches", () => {
    const routes = defineRoutes([
      {
        path: "/products/:id",
        tag: "app-product",
        loader({ params }) {
          const id: string = params.id
          // @ts-expect-error - "slug" is not a param of "/products/:id"
          void params.slug
          return id
        },
        action({ params }) {
          const id: string = params.id
          return id
        },
        props({ params }) {
          return { productId: params.id }
        },
      },
      {
        path: "/files/:section/:name?",
        tag: "app-files",
        loader({ params }) {
          const section: string = params.section
          const name: string | undefined = params.name
          return [section, name]
        },
      },
      {
        path: "/docs/:rest*",
        tag: "app-docs",
        loader({ params }) {
          const rest: string | undefined = params.rest
          return rest
        },
      },
    ])

    expect(routes[0].path).toBe("/products/:id")
    expect(routes[1].path).toBe("/files/:section/:name?")
    expect(routes[2].path).toBe("/docs/:rest*")
  })

  it("omits an absent wildcard param at runtime", () => {
    const platform = setupPlatform("https://naos.test/docs")
    const outlet = document.createElement("div")
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/docs/:rest*", tag: "app-docs" }]),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const match = router.match("/docs")
    expect(match?.params).toEqual({})
  })

  it("types nested href() paths built with route() and matches every generated href", () => {
    const routes = defineRoutes([
      route("/products/:id", {
        tag: "app-product",
        loader: ({ params }) => {
          const id: string = params.id
          return id
        },
        children: [
          route("/", { tag: "app-product-overview" }),
          route("/reviews/:reviewId", {
            tag: "app-product-reviews",
            children: [route("replies/:replyId?", { tag: "app-product-reply" })],
          }),
          route("*", { tag: "app-product-fallback" }),
        ],
      }),
      route("/plain/:slug", {
        tag: "app-plain",
        loader({ params }) {
          const slug: string = params.slug
          return slug
        },
      }),
    ])

    const platform = setupPlatform("https://naos.test/")
    const outlet = document.createElement("div")
    const router = createRouter({
      outlet,
      routes,
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const overviewHref = router.href("/products/:id", { id: 7 })
    const reviewHref = router.href("/products/:id/reviews/:reviewId", { id: 7, reviewId: 3 })
    const replyHref = router.href("/products/:id/reviews/:reviewId/replies/:replyId?", {
      id: 7,
      reviewId: 3,
      replyId: 9,
    })
    const replyOptionalHref = router.href("/products/:id/reviews/:reviewId/replies/:replyId?", {
      id: 7,
      reviewId: 3,
    })
    const fallbackHref = router.href("/products/:id/*", { id: 7 })
    const plainHref = router.href("/plain/:slug", { slug: "hello" })

    const typeChecks = () => {
      // @ts-expect-error - child path is not a valid top-level href
      router.href("/reviews/:reviewId", { reviewId: 3 })
      // @ts-expect-error - missing parent param `id`
      router.href("/products/:id/reviews/:reviewId", { reviewId: 3 })
      // @ts-expect-error - unknown nested path
      router.href("/products/:id/unknown", { id: 7 })
      // @ts-expect-error - unknown param on nested path
      router.href("/products/:id/reviews/:reviewId", { id: 7, reviewId: 3, extra: "no" })
    }
    void typeChecks

    expect(overviewHref).toBe("/products/7")
    expect(reviewHref).toBe("/products/7/reviews/3")
    expect(replyHref).toBe("/products/7/reviews/3/replies/9")
    expect(replyOptionalHref).toBe("/products/7/reviews/3/replies")
    expect(fallbackHref).toBe("/products/7/*")
    expect(plainHref).toBe("/plain/hello")

    expect(router.match(overviewHref)?.route.tag).toBe("app-product-overview")
    expect(router.match(overviewHref)?.params).toEqual({ id: "7" })
    expect(router.match(reviewHref)?.route.tag).toBe("app-product-reviews")
    expect(router.match(reviewHref)?.params).toEqual({ id: "7", reviewId: "3" })
    expect(router.match(replyHref)?.route.tag).toBe("app-product-reply")
    expect(router.match(replyHref)?.params).toEqual({ id: "7", reviewId: "3", replyId: "9" })
    expect(router.match(replyOptionalHref)?.route.tag).toBe("app-product-reply")
    expect(router.match(replyOptionalHref)?.params).toEqual({ id: "7", reviewId: "3" })
    expect(router.match("/products/7/anything")?.route.tag).toBe("app-product-fallback")
    expect(router.match(plainHref)?.route.tag).toBe("app-plain")

    // Plain `NaosRoute[]` with `string` paths terminates without recursing forever.
    const dynamicRoutes: readonly NaosRoute[] = [{ path: "/dynamic", tag: "app-dynamic" }]
    const dynamicRouter = createRouter({
      outlet,
      routes: dynamicRoutes,
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    expect(dynamicRouter.href("/dynamic")).toBe("/dynamic")
  })

  it("threads parent route params into child loaders, actions, guards, and match callbacks", async () => {
    const seen: Record<string, unknown> = {}

    const routes = defineRoutes([
      route("/orgs/:orgId", {
        createElement({ params }) {
          const orgId: string = params.orgId
          seen.layoutElement = orgId
          const el = document.createElement("section")
          el.innerHTML = `<div data-naos-router-outlet></div>`
          return el
        },
        children: (child) => [
          child("/", {
            tag: "app-org-overview",
            loader({ params }) {
              const orgId: string = params.orgId
              // @ts-expect-error - index child has no projectId param
              void params.projectId
              return { orgId }
            },
          }),
          child("/projects/:projectId", {
            createElement({ params }) {
              const pair: [string, string] = [params.orgId, params.projectId]
              seen.projectElement = pair
              const el = document.createElement("div")
              el.innerHTML = `<div data-naos-router-outlet></div>`
              return el
            },
            canEnter({ params }) {
              seen.projectGuard = `${params.orgId}/${params.projectId}`
              return true
            },
            loader({ params }) {
              const orgId: string = params.orgId
              const projectId: string = params.projectId
              // @ts-expect-error - taskId belongs only to the grandchild
              void params.taskId
              seen.projectLoader = { orgId, projectId }
              return { orgId, projectId }
            },
            children: (grandchild) => [
              grandchild("/tasks/:taskId", {
                tag: "app-org-task",
                canEnter({ params }) {
                  seen.taskGuard = [params.orgId, params.projectId, params.taskId]
                  return true
                },
                loader({ params, route: matchedRoute }) {
                  const orgId: string = params.orgId
                  const projectId: string = params.projectId
                  const taskId: string = params.taskId
                  const childPath: "/tasks/:taskId" = matchedRoute.path
                  // @ts-expect-error - unknown param on grandchild
                  void params.missing
                  seen.taskLoader = { orgId, projectId, taskId, childPath }
                  return { orgId, projectId, taskId }
                },
                action({ params }) {
                  const triple: [string, string, string] = [
                    params.orgId,
                    params.projectId,
                    params.taskId,
                  ]
                  seen.taskAction = triple
                  return { saved: triple }
                },
                props({ params }) {
                  return { key: `${params.orgId}:${params.projectId}:${params.taskId}` }
                },
                attrs({ params }) {
                  return { "data-task": `${params.orgId}-${params.taskId}` }
                },
                meta({ params }) {
                  return { title: `${params.orgId}/${params.projectId}/${params.taskId}` }
                },
              }),
            ],
          }),
        ],
      }),
    ])

    const platform = setupPlatform("https://naos.test/")
    const outlet = document.createElement("main")
    const router = createRouter({
      outlet,
      routes,
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const taskHref = router.href("/orgs/:orgId/projects/:projectId/tasks/:taskId", {
      orgId: "acme",
      projectId: "web",
      taskId: 42,
    })
    expect(taskHref).toBe("/orgs/acme/projects/web/tasks/42")

    expect(() =>
      // @ts-expect-error - missing grandparent param `orgId`
      router.href("/orgs/:orgId/projects/:projectId/tasks/:taskId", {
        projectId: "web",
        taskId: 42,
      }),
    ).toThrow('Missing route param "orgId"')

    const match = await router.navigate(taskHref)
    expect(match?.params).toEqual({ orgId: "acme", projectId: "web", taskId: "42" })
    expect(match?.data).toEqual({ orgId: "acme", projectId: "web", taskId: "42" })
    expect(seen.layoutElement).toBe("acme")
    expect(seen.projectElement).toEqual(["acme", "web"])
    expect(seen.projectGuard).toBe("acme/web")
    expect(seen.projectLoader).toEqual({ orgId: "acme", projectId: "web" })
    expect(seen.taskGuard).toEqual(["acme", "web", "42"])
    expect(seen.taskLoader).toEqual({
      orgId: "acme",
      projectId: "web",
      taskId: "42",
      childPath: "/tasks/:taskId",
    })

    const submitMatch = await router.submit(taskHref, { method: "post" })
    expect(submitMatch?.actionData).toEqual({ saved: ["acme", "web", "42"] })
    expect(seen.taskAction).toEqual(["acme", "web", "42"])
  })
})

describe("guards on submissions and prefetch", () => {
  function setupGuardedAdmin(parentGuard: () => boolean | string) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const parentLoad = vi.fn()
    const parentLoader = vi.fn(() => ({ nav: [] }))
    const childLoad = vi.fn()
    const childLoader = vi.fn(() => ({ users: [] }))
    const childAction = vi.fn(() => ({ saved: true }))
    const childGuard = vi.fn(() => true)
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/login", tag: "app-guard-login" },
        {
          path: "/admin",
          createElement() {
            const element = document.createElement("section")
            element.innerHTML = `<div data-naos-router-outlet></div>`
            return element
          },
          canEnter: parentGuard,
          load: parentLoad,
          loader: parentLoader,
          children: [
            {
              path: "users",
              tag: "app-guard-users",
              canEnter: childGuard,
              load: childLoad,
              loader: childLoader,
              action: childAction,
            },
          ],
        },
      ] as const),
    })
    const aborts: string[] = []
    router.addEventListener("naos:navigationabort", (event) => {
      aborts.push((event as CustomEvent<{ reason: string }>).detail.reason)
    })
    return {
      aborts,
      childAction,
      childGuard,
      childLoad,
      childLoader,
      outlet,
      parentLoad,
      parentLoader,
      router,
    }
  }

  it("does not run an action, loaders or the view when a layout guard denies a submission", async () => {
    const { aborts, childAction, childLoader, outlet, parentLoader, router } = setupGuardedAdmin(
      () => false,
    )
    const actionStarts = vi.fn()
    router.addEventListener("naos:actionstart", actionStarts)

    await expect(
      router.submit("/admin/users", { formData: { name: "ada" }, method: "post" }),
    ).resolves.toBeNull()

    expect(childAction).not.toHaveBeenCalled()
    expect(parentLoader).not.toHaveBeenCalled()
    expect(childLoader).not.toHaveBeenCalled()
    expect(outlet.querySelector("app-guard-users")).toBeNull()
    expect(aborts).toEqual(["blocked"])
    // Nothing started that would need an actioncommit or actionerror.
    expect(actionStarts).not.toHaveBeenCalled()
  })

  it("checks the leaf guard of a submission too", async () => {
    const { childAction, childGuard, router } = setupGuardedAdmin(() => true)
    childGuard.mockReturnValue(false)

    await expect(
      router.submit("/admin/users", { formData: {}, method: "post" }),
    ).resolves.toBeNull()

    expect(childGuard).toHaveBeenCalledTimes(1)
    expect(childAction).not.toHaveBeenCalled()
  })

  it("follows a guard redirect instead of running the submitted action", async () => {
    const { childAction, outlet, router } = setupGuardedAdmin(() => "/login")

    const match = await router.submit("/admin/users", { formData: {}, method: "post" })

    expect(match?.route.path).toBe("/login")
    expect(childAction).not.toHaveBeenCalled()
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-guard-login")
  })

  it("does not warm modules or loaders of a route its guards keep out", async () => {
    for (const parentGuard of [() => false, () => "/login"]) {
      const { childLoad, childLoader, parentLoad, parentLoader, router } =
        setupGuardedAdmin(parentGuard)

      await router.prefetch("/admin/users")

      expect(parentLoad).not.toHaveBeenCalled()
      expect(childLoad).not.toHaveBeenCalled()
      expect(parentLoader).not.toHaveBeenCalled()
      expect(childLoader).not.toHaveBeenCalled()
    }
  })
})

describe("guard redirects and history", () => {
  function setupAccountRouter() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-history-home" },
        { path: "/login", tag: "app-history-login" },
        {
          path: "/account",
          createElement() {
            const element = document.createElement("section")
            element.innerHTML = `<div data-naos-router-outlet></div>`
            return element
          },
          canEnter: () => "/login",
          children: [{ path: "settings", tag: "app-history-settings" }],
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { outlet, platform, router }
  }

  it("keeps the entry the user came from when a layout guard redirects a push", async () => {
    const { outlet, platform, router } = setupAccountRouter()
    router.start()
    await waitForRouterWork()

    const match = await router.navigate("/account/settings")

    expect(match?.url.pathname).toBe("/login")
    expect(platform.entries()).toEqual({ index: 1, paths: ["/", "/login"] })

    platform.history.back()
    await vi.waitFor(() =>
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-history-home"),
    )
    expect(platform.entries().index).toBe(0)
    router.stop()
  })

  it("still replaces the entry when the redirected navigation was a replace", async () => {
    const { platform, router } = setupAccountRouter()
    router.start()
    await waitForRouterWork()

    await router.navigate("/account/settings", { replace: true })

    expect(platform.entries()).toEqual({ index: 0, paths: ["/login"] })
    router.stop()
  })
})

describe("navigations that end without committing", () => {
  function setupDeniedRouter(options: { readonly notFound?: boolean } = {}) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/")
    let admin = true
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-denied-home" },
        { path: "/admin", tag: "app-denied-admin", canEnter: () => admin },
      ] as const),
      ...(options.notFound ? { notFound: { tag: "app-denied-missing" } } : {}),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const aborts: string[] = []
    router.addEventListener("naos:navigationabort", (event) => {
      aborts.push((event as CustomEvent<{ reason: string }>).detail.reason)
    })
    return {
      aborts,
      outlet,
      platform,
      router,
      signOut() {
        admin = false
      },
    }
  }

  it("puts the URL back when back/forward reaches a route whose guard now denies", async () => {
    const { aborts, outlet, platform, router, signOut } = setupDeniedRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/admin")
    await router.navigate("/")
    const home = outlet.firstElementChild
    signOut()

    platform.history.back()
    await vi.waitFor(() => expect(aborts).toEqual(["blocked"]))

    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    expect(router.currentMatch?.url.pathname).toBe("/")
    router.stop()
  })

  it("puts the URL back when back/forward reaches an unmatched URL without a notFound route", async () => {
    const { aborts, outlet, platform, router } = setupDeniedRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/admin")
    const admin = outlet.firstElementChild

    platform.history.pushState(null, "", "https://naos.test/nowhere")
    platform.dispatchPopState()
    await vi.waitFor(() => expect(aborts).toEqual(["not-found"]))

    expect(platform.location.href).toBe("https://naos.test/admin")
    expect(outlet.firstElementChild).toBe(admin)
    router.stop()
  })

  it("ends a denied push navigation with an abort event and leaves history alone", async () => {
    const { aborts, platform, router, signOut } = setupDeniedRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const starts = vi.fn()
    router.addEventListener("naos:navigationstart", starts)
    signOut()

    await expect(router.navigate("/admin")).resolves.toBeNull()

    expect(starts).toHaveBeenCalledTimes(1)
    expect(aborts).toEqual(["blocked"])
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    router.stop()
  })
})

describe("action results", () => {
  it("treats an action result with a `to` field as data, not as a redirect", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/invite",
          tag: "app-invite",
          action: ({ formData }) => ({ sent: true, to: String(formData.get("email")) }),
        },
      ] as const),
    })

    const match = await router.submit("/invite", {
      formData: { email: "bob@example.com" },
      method: "post",
    })

    expect(match?.url.pathname).toBe("/invite")
    expect(match?.actionData).toEqual({ sent: true, to: "bob@example.com" })
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-invite")
  })

  it("still follows a copy of a redirect() result", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/done", tag: "app-invite-done" },
        { path: "/invite", tag: "app-invite", action: () => ({ ...redirect("/done") }) },
      ] as const),
    })

    const match = await router.submit("/invite", { formData: {}, method: "post" })

    expect(match?.url.pathname).toBe("/done")
  })
})

describe("failed mounts", () => {
  type FakeTransitionDocument = Omit<Document, "startViewTransition"> & {
    startViewTransition?: (callback: () => void) => {
      finished?: Promise<unknown>
      updateCallbackDone?: Promise<unknown>
      skipTransition?: () => void
    }
  }

  // Like browsers: the update callback runs asynchronously, its outcome
  // settles updateCallbackDone, and the animation finishes later.
  function installTransition() {
    const transitionDocument = document as unknown as FakeTransitionDocument
    const control = { finish: () => {}, skipTransition: vi.fn() }
    transitionDocument.startViewTransition = (callback) => {
      const updateCallbackDone = Promise.resolve().then(callback)
      const finished = new Promise((resolve, reject) => {
        updateCallbackDone.catch(reject)
        control.finish = () => resolve(undefined)
      })
      return { finished, updateCallbackDone, skipTransition: control.skipTransition }
    }
    return {
      control,
      uninstall: () => delete transitionDocument.startViewTransition,
    }
  }

  function setupMountRouter(options: { readonly error?: boolean } = {}) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-mount-home" },
        { path: "/next", tag: "app-mount-next" },
        {
          path: "/broken",
          tag: "app-mount-broken",
          props() {
            throw new Error("props failed")
          },
        },
      ] as const),
      ...(options.error ? { error: { tag: "app-mount-error" } } : {}),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const errors = vi.fn()
    router.addEventListener("naos:navigationerror", errors)
    return { errors, outlet, platform, router }
  }

  it("reports a mount failure inside a view transition as a navigation error", async () => {
    const { control, uninstall } = installTransition()
    const { errors, outlet, platform, router } = setupMountRouter()
    try {
      router.start()
      await waitForRouterWork()
      const home = outlet.firstElementChild
      const commits = vi.fn()
      router.addEventListener("naos:navigationcommit", commits)

      // Rejects with the DOM update, without waiting for the animation.
      await expect(router.navigate("/broken", { viewTransition: true })).rejects.toThrow(
        "props failed",
      )

      expect(errors).toHaveBeenCalledTimes(1)
      expect(commits).not.toHaveBeenCalled()
      expect(control.skipTransition).toHaveBeenCalledTimes(1)
      expect(outlet.firstElementChild).toBe(home)
      expect(router.currentMatch?.url.pathname).toBe("/home")
      expect(router.activeViewTransition).toBeNull()
      // History went to /broken before the mount failed; it goes back.
      expect(platform.location.href).toBe("https://naos.test/home")
    } finally {
      control.finish()
      uninstall()
      router.stop()
    }
  })

  it("commits the error route with a single history entry when a mount fails", async () => {
    for (const viewTransition of [false, true]) {
      const { control, uninstall } = installTransition()
      const { errors, outlet, platform, router } = setupMountRouter({ error: true })
      try {
        router.start()
        await waitForRouterWork()

        const match = await router.navigate("/broken", { viewTransition })

        expect(match?.route.tag).toBe("app-mount-error")
        expect(errors).toHaveBeenCalledTimes(1)
        expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-mount-error")
        expect(platform.entries()).toEqual({ index: 1, paths: ["/home", "/broken"] })
      } finally {
        control.finish()
        uninstall()
        router.stop()
      }
    }
  })

  it("restores scroll once the view transition updated the DOM, not when it finished", async () => {
    const { control, uninstall } = installTransition()
    const { platform, router } = setupMountRouter()
    try {
      router.start()
      await waitForRouterWork()
      platform.setScroll({ x: 0, y: 400 })

      const pending = router.navigate("/next", { viewTransition: true })
      await vi.waitFor(() => expect(platform.scrollToCalls).toContainEqual({ x: 0, y: 0 }))
      expect(router.activeViewTransition?.url.pathname).toBe("/next")

      control.finish()
      await expect(pending).resolves.not.toBeNull()
      expect(router.activeViewTransition).toBeNull()
    } finally {
      uninstall()
      router.stop()
    }
  })
})

describe("lazy route modules", () => {
  it("loads the module again when the navigation that started the load was aborted", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const pendingLoads: Array<() => void> = []
    const load = vi.fn(
      (navigation: NaosRouteMatch["navigation"]) =>
        new Promise<void>((resolve, reject) => {
          navigation.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          )
          pendingLoads.push(resolve)
        }),
    )
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/lazy", tag: "app-lazy-module", load }] as const),
    })
    const errors = vi.fn()
    router.addEventListener("naos:navigationerror", errors)

    const first = router.navigate("/lazy")
    const second = router.navigate("/lazy?again")
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    pendingLoads.at(-1)?.()

    await expect(first).resolves.toBeNull()
    const match = await second
    expect(match?.url.search).toBe("?again")
    expect(errors).not.toHaveBeenCalled()
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-lazy-module")
  })
})

describe("review follow-ups", () => {
  function setupOutlet() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  function abortReasons(router: EventTarget) {
    const reasons: Array<{ id: number; reason: string }> = []
    router.addEventListener("naos:navigationabort", (event) => {
      const detail = (event as CustomEvent<{ navigation: { id: number }; reason: string }>).detail
      reasons.push({ id: detail.navigation.id, reason: detail.reason })
    })
    return reasons
  }

  it("does not let a guard redirect that returns late supersede a newer navigation", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/login", tag: "app-late-login" },
        { path: "/new", tag: "app-late-new" },
        { path: "/guarded", tag: "app-late-guarded", canEnter: () => "/login" },
      ] as const),
    })

    const first = router.navigate("/guarded")
    await Promise.resolve()
    const second = router.navigate("/new")

    await expect(first).resolves.toBeNull()
    expect((await second)?.url.pathname).toBe("/new")
    expect(router.currentMatch?.url.pathname).toBe("/new")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-late-new")
  })

  it("puts the URL back when back/forward reaches a guard that redirects to an unmatched URL", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let admin = true
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-traverse-home" },
        { path: "/admin", tag: "app-traverse-admin", canEnter: () => admin || "/nowhere" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const reasons = abortReasons(router)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/admin")
    await router.navigate("/")
    const home = outlet.firstElementChild
    admin = false

    platform.history.back()
    await vi.waitFor(() => expect(reasons.at(-1)?.reason).toBe("not-found"))

    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    router.stop()
  })

  it("keeps the previous view and URL when a nested mount fails without an error route", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-rollback-home" },
        {
          path: "/account",
          createElement() {
            const element = document.createElement("section")
            element.innerHTML = `<div data-naos-router-outlet></div>`
            return element
          },
          children: [
            {
              path: "settings",
              tag: "app-rollback-settings",
              props() {
                throw new Error("settings failed")
              },
            },
          ],
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const home = outlet.firstElementChild

    await expect(router.navigate("/account/settings")).rejects.toThrow("settings failed")

    expect(outlet.firstElementChild).toBe(home)
    expect(outlet.children).toHaveLength(1)
    expect(router.currentMatch?.url.pathname).toBe("/")
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("aborts a prefetch that is still waiting on its guard when a navigation supersedes it", async () => {
    const outlet = setupOutlet()
    let allow: (value: boolean) => void = () => {}
    const load = vi.fn()
    const loader = vi.fn()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/other", tag: "app-pending-other" },
        {
          path: "/admin",
          tag: "app-pending-admin",
          canEnter: () => new Promise<boolean>((resolve) => (allow = resolve)),
          load,
          loader,
        },
      ] as const),
    })

    const prefetch = router.prefetch("/admin")
    await router.navigate("/other")
    allow(true)
    await prefetch

    expect(load).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
  })

  it("does not abort a committed submission while its view transition finishes", async () => {
    const outlet = setupOutlet()
    let finish: () => void = () => {}
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => {
        finished?: Promise<unknown>
        updateCallbackDone?: Promise<unknown>
      }
    }
    transitionDocument.startViewTransition = (callback) => {
      const updateCallbackDone = Promise.resolve().then(callback)
      return {
        updateCallbackDone,
        finished: new Promise((resolve) => (finish = () => resolve(undefined))),
      }
    }
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/save", tag: "app-vt-save", action: () => ({ saved: true }) },
        { path: "/denied", tag: "app-vt-denied", canEnter: () => false },
      ] as const),
    })
    const events: string[] = []
    for (const name of ["naos:navigationcommit", "naos:actioncommit", "naos:navigationabort"]) {
      router.addEventListener(name, (event) => {
        const detail = (event as CustomEvent<{ navigation: { id: number } }>).detail
        events.push(`${name.slice(5)}:${detail.navigation.id}`)
      })
    }
    try {
      const pending = router.submit("/save", {
        formData: {},
        method: "post",
        viewTransition: true,
      })
      await vi.waitFor(() => expect(events).toContain("actioncommit:1"))
      const mounted = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }

      await router.navigate("/denied")
      finish()
      await expect(pending).resolves.not.toBeNull()

      expect(events).toEqual(["navigationcommit:1", "actioncommit:1", "navigationabort:2"])
      expect(mounted.naosRoute?.navigation.signal.aborted).toBe(false)
    } finally {
      delete transitionDocument.startViewTransition
    }
  })

  it("ends a redirecting submission's navigation with an abort event", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/done", tag: "app-redirect-done" },
        { path: "/save", tag: "app-redirect-save", action: () => redirect("/done") },
      ] as const),
    })
    const reasons = abortReasons(router)
    const commits = vi.fn()
    router.addEventListener("naos:actioncommit", commits)

    const match = await router.submit("/save", { formData: {}, method: "post" })

    expect(match?.url.pathname).toBe("/done")
    expect(commits).toHaveBeenCalledTimes(1)
    expect(reasons).toEqual([{ id: 1, reason: "superseded" }])
  })
})

describe("review follow-ups, round 2", () => {
  function setupOutlet() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  function layout() {
    const element = document.createElement("section")
    element.innerHTML = `<div data-naos-router-outlet></div>`
    return element
  }

  function abortEvents(router: EventTarget) {
    const events: Array<{ id: number; reason: string }> = []
    router.addEventListener("naos:navigationabort", (event) => {
      const detail = (event as CustomEvent<{ navigation: { id: number }; reason: string }>).detail
      events.push({ id: detail.navigation.id, reason: detail.reason })
    })
    return events
  }

  it("fails before mounting when a route's title or meta callback throws", async () => {
    for (const broken of [
      {
        path: "/broken",
        tag: "app-head-broken",
        title: (): string => {
          throw new Error("head failed")
        },
      },
      {
        path: "/broken",
        tag: "app-head-broken",
        meta: (): never => {
          throw new Error("head failed")
        },
      },
    ]) {
      const outlet = setupOutlet()
      const platform = setupPlatform("https://naos.test/")
      const router = createRouter({
        outlet,
        routes: [{ path: "/", tag: "app-head-home" }, broken],
        ...({ platform: platform.routerPlatform } as { platform: unknown }),
      })
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
      const home = outlet.firstElementChild

      await expect(router.navigate("/broken")).rejects.toThrow("head failed")

      expect(outlet.firstElementChild).toBe(home)
      expect(router.currentMatch?.url.pathname).toBe("/")
      expect(platform.location.href).toBe("https://naos.test/")
      router.stop()
    }
  })

  it("puts the URL back when back/forward redirects to a route whose mount fails", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let admin = true
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r2-home" },
        {
          path: "/login",
          tag: "app-r2-login",
          props() {
            throw new Error("login failed")
          },
        },
        { path: "/admin", tag: "app-r2-admin", canEnter: () => admin || "/login" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const errors = vi.fn()
    router.addEventListener("naos:navigationerror", errors)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/admin")
    await router.navigate("/")
    const home = outlet.firstElementChild
    admin = false

    platform.history.back()
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1))

    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    router.stop()
  })

  it("puts the URL back when a denied push supersedes a pending back/forward", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let allowA: (value: boolean) => void = () => {}
    let guardA = false
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r2-home" },
        {
          path: "/a",
          tag: "app-r2-a",
          canEnter: () => (guardA ? new Promise<boolean>((resolve) => (allowA = resolve)) : true),
        },
        { path: "/d", tag: "app-r2-d", canEnter: () => false },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const aborts = abortEvents(router)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/a")
    await router.navigate("/")
    const home = outlet.firstElementChild
    guardA = true

    platform.history.back()
    await vi.waitFor(() => expect(platform.location.href).toBe("https://naos.test/a"))
    await expect(router.navigate("/d")).resolves.toBeNull()
    allowA(true)
    await waitForRouterWork()

    expect(aborts.map((event) => event.reason)).toEqual(["superseded", "blocked"])
    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    router.stop()
  })

  it("leaves a reused layout untouched when a sibling leaf fails to mount", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/admin",
          createElement: layout,
          attrs: ({ url }) => ({ "data-path": url.pathname }),
          children: [
            { path: "a", tag: "app-r2-leaf-a" },
            {
              path: "b",
              tag: "app-r2-leaf-b",
              props() {
                throw new Error("b failed")
              },
            },
          ],
        },
      ] as const),
    })
    await router.navigate("/admin/a")
    const section = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
    const leaf = section.querySelector("app-r2-leaf-a")

    await expect(router.navigate("/admin/b")).rejects.toThrow("b failed")

    expect(outlet.firstElementChild).toBe(section)
    expect(section.getAttribute("data-path")).toBe("/admin/a")
    expect(section.naosRoute?.url.pathname).toBe("/admin/a")
    expect(section.querySelector("app-r2-leaf-a")).toBe(leaf)
  })

  it("does not abort a committed submission when an actioncommit listener navigates", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/save", tag: "app-r2-save", action: () => ({ saved: true }) },
        { path: "/denied", tag: "app-r2-denied", canEnter: () => false },
      ] as const),
    })
    const aborts = abortEvents(router)
    router.addEventListener(
      "naos:actioncommit",
      () => void router.navigate("/denied").catch(() => {}),
      { once: true },
    )

    const match = await router.submit("/save", { formData: {}, method: "post" })
    await waitForRouterWork()

    expect(match?.actionData).toEqual({ saved: true })
    const mounted = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }
    expect(mounted.naosRoute?.navigation.signal.aborted).toBe(false)
    expect(aborts).toEqual([{ id: 2, reason: "blocked" }])
  })

  it("reports a failing focus target after a commit instead of failing the submission", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const globals = globalThis as { reportError?: (error: unknown) => void }
    const originalReportError = globals.reportError
    const reported = vi.fn()
    globals.reportError = reported
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r2-home" },
        {
          path: "/save",
          tag: "app-r2-save",
          action: () => ({ saved: true }),
          focusTarget: () => {
            throw new Error("focus failed")
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const actionErrors = vi.fn()
    router.addEventListener("naos:actionerror", actionErrors)
    try {
      const match = await router.submit("/save", { formData: {}, method: "post" })

      expect(match?.actionData).toEqual({ saved: true })
      expect(actionErrors).not.toHaveBeenCalled()
      expect(reported).toHaveBeenCalledWith(expect.objectContaining({ message: "focus failed" }))
      expect(platform.location.href).toBe("https://naos.test/save")
    } finally {
      if (originalReportError) globals.reportError = originalReportError
      else delete globals.reportError
    }
  })

  it("lets a navigationabort listener take over from a redirecting submission", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/done", tag: "app-r2-done" },
        { path: "/other", tag: "app-r2-other" },
        { path: "/save", tag: "app-r2-save", action: () => redirect("/done") },
      ] as const),
    })
    const aborts = abortEvents(router)
    const takeOver = vi.fn(() => void router.navigate("/other"))
    router.addEventListener("naos:navigationabort", takeOver)

    await expect(router.submit("/save", { formData: {}, method: "post" })).resolves.toBeNull()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/other"))

    expect(takeOver).toHaveBeenCalledTimes(1)
    expect(aborts).toEqual([{ id: 1, reason: "superseded" }])
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-r2-other")
  })

  it("restores the previous history state when a same-URL push fails to mount", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/page")
    let broken = false
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/page",
          tag: "app-r2-page",
          props() {
            if (broken) throw new Error("page failed")
            return {}
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const state = platform.history.state
    broken = true

    await expect(router.navigate("/page")).rejects.toThrow("page failed")

    expect(platform.history.state).toEqual(state)
    router.stop()
  })
})

describe("review follow-ups, round 3", () => {
  function setupOutlet(extra = "") {
    document.body.innerHTML = `${extra}<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  function abortEvents(router: EventTarget) {
    const events: Array<{ id: number; reason: string }> = []
    router.addEventListener("naos:navigationabort", (event) => {
      const detail = (event as CustomEvent<{ navigation: { id: number }; reason: string }>).detail
      events.push({ id: detail.navigation.id, reason: detail.reason })
    })
    return events
  }

  it("commits even when the page contains a malformed link", async () => {
    const outlet = setupOutlet(`<a href="http://[">broken</a><a href="/save">Save</a>`)
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/save", tag: "app-r3-save", action: () => ({ saved: true }) },
      ] as const),
    })
    const commits = vi.fn()
    router.addEventListener("naos:actioncommit", commits)

    const match = await router.submit("/save", { formData: {}, method: "post" })

    expect(match?.actionData).toEqual({ saved: true })
    expect(commits).toHaveBeenCalledTimes(1)
    expect(document.querySelector('a[href="/save"]')?.getAttribute("aria-current")).toBe("page")
  })

  it("lets a navigationabort listener take over from a guard redirect", async () => {
    for (const start of ["navigate", "submit"] as const) {
      const outlet = setupOutlet()
      const router = createRouter({
        outlet,
        routes: defineRoutes([
          { path: "/login", tag: "app-r3-login" },
          { path: "/other", tag: "app-r3-other" },
          {
            path: "/admin",
            tag: "app-r3-admin",
            canEnter: () => "/login",
            action: () => ({ saved: true }),
          },
        ] as const),
      })
      const aborts = abortEvents(router)
      const takeOver = vi.fn(() => void router.navigate("/other"))
      router.addEventListener("naos:navigationabort", takeOver)

      const pending =
        start === "navigate"
          ? router.navigate("/admin")
          : router.submit("/admin", { formData: {}, method: "post" })
      await expect(pending).resolves.toBeNull()
      await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/other"))

      expect(takeOver).toHaveBeenCalledTimes(1)
      expect(aborts).toEqual([{ id: 1, reason: "superseded" }])
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-r3-other")
    }
  })

  it("does not mount a submission that a route callback superseded", async () => {
    const outlet = setupOutlet()
    let redirectOnce = true
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/denied", tag: "app-r3-denied", canEnter: () => false },
        {
          path: "/save",
          tag: "app-r3-save",
          action: () => ({ saved: true }),
          title: () => {
            if (redirectOnce) {
              redirectOnce = false
              void router.navigate("/denied")
            }
            return "Save"
          },
        },
      ] as const),
    })
    const aborts = abortEvents(router)
    const commits = vi.fn()
    router.addEventListener("naos:navigationcommit", commits)
    router.addEventListener("naos:actioncommit", commits)

    await expect(router.submit("/save", { formData: {}, method: "post" })).resolves.toBeNull()
    await waitForRouterWork()

    expect(commits).not.toHaveBeenCalled()
    expect(aborts).toEqual([
      { id: 1, reason: "superseded" },
      { id: 2, reason: "blocked" },
    ])
    expect(outlet.firstElementChild).toBeNull()
  })

  it("puts the URL back when a navigationstart listener redirects a back/forward to nowhere", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r3-home" },
        { path: "/a", tag: "app-r3-a" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const aborts = abortEvents(router)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    await router.navigate("/a")
    await router.navigate("/")
    const home = outlet.firstElementChild
    router.addEventListener("naos:navigationstart", (event) => {
      const { navigation } = (event as CustomEvent<{ navigation: { type: string } }>).detail
      if (navigation.type === "traverse") void router.navigate("/nowhere")
    })

    platform.history.back()
    await vi.waitFor(() => expect(aborts.at(-1)?.reason).toBe("not-found"))

    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    router.stop()
  })

  it("leaves a reused layout untouched when the new leaf's property setter throws", async () => {
    class AppR3Throwing extends HTMLElement {
      set value(_value: unknown) {
        throw new Error("setter failed")
      }
    }
    if (!customElements.get("app-r3-throwing"))
      customElements.define("app-r3-throwing", AppR3Throwing)
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/layout",
          createElement() {
            const element = document.createElement("section")
            element.innerHTML = `<div data-naos-router-outlet></div>`
            return element
          },
          attrs: ({ url }) => ({ "data-path": url.pathname }),
          children: [
            { path: "a", tag: "app-r3-leaf-a" },
            { path: "b", tag: "app-r3-throwing", props: () => ({ value: 1 }) },
          ],
        },
      ] as const),
    })
    await router.navigate("/layout/a")
    const section = outlet.firstElementChild as HTMLElement & { naosRoute?: NaosRouteMatch }

    await expect(router.navigate("/layout/b")).rejects.toThrow("setter failed")

    expect(section.getAttribute("data-path")).toBe("/layout/a")
    expect(section.naosRoute?.url.pathname).toBe("/layout/a")
    expect(section.querySelector("app-r3-leaf-a")).not.toBeNull()
  })
})

describe("review follow-ups, round 4", () => {
  function setupOutlet() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  function abortEvents(router: EventTarget) {
    const events: Array<{ id: number; reason: string }> = []
    router.addEventListener("naos:navigationabort", (event) => {
      const detail = (event as CustomEvent<{ navigation: { id: number }; reason: string }>).detail
      events.push({ id: detail.navigation.id, reason: detail.reason })
    })
    return events
  }

  async function startAt(router: { start(): void; currentMatch: unknown }) {
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
  }

  it("does not mount a route whose element's property setter starts a newer navigation", async () => {
    let navigateAway: () => void = () => {}
    class AppR4Redirecting extends HTMLElement {
      set value(_value: unknown) {
        navigateAway()
      }
    }
    if (!customElements.get("app-r4-redirecting"))
      customElements.define("app-r4-redirecting", AppR4Redirecting)
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r4-home" },
        { path: "/denied", tag: "app-r4-denied", canEnter: () => false },
        { path: "/a", tag: "app-r4-redirecting", props: () => ({ value: 1 }) },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild
    const commits = vi.fn()
    router.addEventListener("naos:navigationcommit", commits)
    navigateAway = () => {
      navigateAway = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/a")).resolves.toBeNull()

    expect(commits).not.toHaveBeenCalled()
    expect(outlet.firstElementChild).toBe(home)
    expect(router.currentMatch?.url.pathname).toBe("/")
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("rolls the mount and its history entry back when a connected callback starts a newer navigation", async () => {
    let navigateAway: () => void = () => {}
    class AppR4Connecting extends HTMLElement {
      connectedCallback() {
        navigateAway()
      }
    }
    if (!customElements.get("app-r4-connecting"))
      customElements.define("app-r4-connecting", AppR4Connecting)
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r4-home" },
        { path: "/denied", tag: "app-r4-denied", canEnter: () => false },
        { path: "/a", tag: "app-r4-connecting" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild
    const commits = vi.fn()
    router.addEventListener("naos:navigationcommit", commits)
    navigateAway = () => {
      navigateAway = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/a")).resolves.toBeNull()

    expect(commits).not.toHaveBeenCalled()
    expect(outlet.firstElementChild).toBe(home)
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("reports a guard redirect to an unparsable URL as a navigation error", async () => {
    for (const start of ["navigate", "submit"] as const) {
      const outlet = setupOutlet()
      const router = createRouter({
        outlet,
        routes: defineRoutes([
          {
            path: "/guarded",
            tag: "app-r4-guarded",
            canEnter: () => "http://[",
            action: () => ({ saved: true }),
          },
        ] as const),
      })
      const errors = vi.fn()
      router.addEventListener("naos:navigationerror", errors)
      const aborts = abortEvents(router)

      const pending =
        start === "navigate"
          ? router.navigate("/guarded")
          : router.submit("/guarded", { formData: {}, method: "post" })
      await expect(pending).rejects.toThrow(TypeError)

      expect(errors).toHaveBeenCalledTimes(1)
      expect(aborts).toEqual([])
    }
  })

  it("puts the URL back when back/forward reaches a guard redirecting to an unparsable URL", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let admin = true
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r4-home" },
        { path: "/admin", tag: "app-r4-admin", canEnter: () => admin || "http://[" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const errors = vi.fn()
    router.addEventListener("naos:navigationerror", errors)
    await startAt(router)
    await router.navigate("/admin")
    await router.navigate("/")
    const home = outlet.firstElementChild
    admin = false

    platform.history.back()
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1))

    expect(platform.location.href).toBe("https://naos.test/")
    expect(outlet.firstElementChild).toBe(home)
    router.stop()
  })

  it("leaves no history entry when the error route's own callback starts a newer navigation", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let navigateAway: () => void = () => {}
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r4-home" },
        { path: "/denied", tag: "app-r4-denied", canEnter: () => false },
        {
          path: "/broken",
          tag: "app-r4-broken",
          loader() {
            throw new Error("loader failed")
          },
        },
      ] as const),
      error: {
        tag: "app-r4-error",
        title: () => {
          navigateAway()
          return "Error"
        },
      },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild
    navigateAway = () => {
      navigateAway = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/broken")).resolves.toBeNull()

    expect(outlet.firstElementChild).toBe(home)
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    router.stop()
  })

  it("takes its history entry back when a navigationerror listener navigates after a failed mount", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r4-home" },
        { path: "/denied", tag: "app-r4-denied", canEnter: () => false },
        {
          // No child outlet: the mount fails after history advanced.
          path: "/layout",
          createElement: () => document.createElement("section"),
          children: [{ path: "leaf", tag: "app-r4-leaf" }],
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild
    router.addEventListener(
      "naos:navigationerror",
      () => void router.navigate("/denied").catch(() => {}),
      { once: true },
    )

    await expect(router.navigate("/layout/leaf")).resolves.toBeNull()

    expect(outlet.firstElementChild).toBe(home)
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("does not follow a redirect after an abort listener's navigation already ended", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/login", tag: "app-r4-login" },
        { path: "/guarded", tag: "app-r4-guarded", canEnter: () => "/login" },
      ] as const),
    })
    const aborts = abortEvents(router)
    // A flag, not `once`: happy-dom removes a once-listener only after it ran.
    let takeOver = true
    router.addEventListener("naos:navigationabort", () => {
      if (!takeOver) return
      takeOver = false
      void router.navigate("/unknown")
    })

    await expect(router.navigate("/guarded")).resolves.toBeNull()
    await waitForRouterWork()

    expect(aborts).toEqual([
      { id: 1, reason: "superseded" },
      { id: 2, reason: "not-found" },
    ])
    expect(router.currentMatch).toBeNull()
    expect(outlet.querySelector("app-r4-login")).toBeNull()
  })

  it("sends one abort event when a navigationstart listener replaces an unmatched navigation", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/home", tag: "app-r4-home" }] as const),
    })
    const aborts = abortEvents(router)
    let replace = true
    router.addEventListener("naos:navigationstart", () => {
      if (!replace) return
      replace = false
      void router.navigate("/home")
    })

    await expect(router.navigate("/nowhere")).resolves.toBeNull()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/home"))

    expect(aborts).toEqual([{ id: 1, reason: "superseded" }])
  })
})

describe("review follow-ups, round 5", () => {
  function setupOutlet() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  async function startAt(router: { start(): void; currentMatch: unknown }) {
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
  }

  // No child outlet: a mount of /layout/leaf fails after history advanced.
  const brokenLayout = {
    path: "/layout",
    createElement: () => document.createElement("section"),
    children: [{ path: "leaf", tag: "app-r5-leaf" }],
  } as const

  it("takes the failed mount's history entry back when the error route gets superseded", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    let navigateAway: () => void = () => {}
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-r5-home" },
        { path: "/denied", tag: "app-r5-denied", canEnter: () => false },
        brokenLayout,
      ] as const),
      error: {
        tag: "app-r5-error",
        title: () => {
          navigateAway()
          return "Error"
        },
      },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild
    navigateAway = () => {
      navigateAway = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/layout/leaf")).resolves.toBeNull()

    expect(outlet.firstElementChild).toBe(home)
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("puts the URL back when the error route itself fails after a failed mount", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/", tag: "app-r5-home" }, brokenLayout] as const),
      error: {
        tag: "app-r5-error",
        props() {
          throw new Error("error view failed")
        },
      },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    const home = outlet.firstElementChild

    await expect(router.navigate("/layout/leaf")).rejects.toThrow("error view failed")

    expect(outlet.firstElementChild).toBe(home)
    expect(platform.location.href).toBe("https://naos.test/")
    router.stop()
  })

  it("does not take back a history entry that something else rewrote with the same URL", async () => {
    let connectHook: () => void = () => {}
    class AppR5Connecting extends HTMLElement {
      connectedCallback() {
        connectHook()
      }
    }
    if (!customElements.get("app-r5-connecting"))
      customElements.define("app-r5-connecting", AppR5Connecting)
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/b")
    let slowB = false
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-r5-connecting" },
        {
          path: "/b",
          tag: "app-r5-b",
          loader: () => (slowB ? new Promise(() => {}) : null),
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    await startAt(router)
    await router.navigate("/a")
    const mountedA = outlet.firstElementChild
    slowB = true

    // Back to /b stays pending, so the address bar shows /b over the /a view.
    platform.history.back()
    await vi.waitFor(() => expect(platform.location.href).toBe("https://naos.test/b"))
    connectHook = () => {
      connectHook = () => {}
      // Ends synchronously and writes /a (the mounted view) back into history.
      void router.navigate("/nowhere")
    }
    await expect(router.navigate("/a")).resolves.toBeNull()

    expect(outlet.firstElementChild).toBe(mountedA)
    expect(platform.location.href).toBe("https://naos.test/a")
    router.stop()
  })

  it("reports an action redirect to an unparsable URL only as an action error", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/save", tag: "app-r5-save", action: () => redirect("http://[") },
      ] as const),
    })
    const commits = vi.fn()
    const actionErrors = vi.fn()
    router.addEventListener("naos:actioncommit", commits)
    router.addEventListener("naos:actionerror", actionErrors)

    await expect(router.submit("/save", { formData: {}, method: "post" })).rejects.toThrow(
      TypeError,
    )

    expect(commits).not.toHaveBeenCalled()
    expect(actionErrors).toHaveBeenCalledTimes(1)
  })

  it("stops mounting deeper levels once a reused layout's setter starts a newer navigation", async () => {
    let sectionHook: () => void = () => {}
    class AppR5Layout extends HTMLElement {
      connectedCallback() {
        if (!this.querySelector("[data-naos-router-outlet]")) {
          this.innerHTML = `<div data-naos-router-outlet></div>`
        }
      }
      set section(_value: unknown) {
        sectionHook()
      }
    }
    if (!customElements.get("app-r5-layout")) customElements.define("app-r5-layout", AppR5Layout)
    const connected = vi.fn()
    class AppR5LeafB extends HTMLElement {
      connectedCallback() {
        connected()
      }
    }
    if (!customElements.get("app-r5-leaf-b")) customElements.define("app-r5-leaf-b", AppR5LeafB)
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/denied", tag: "app-r5-denied", canEnter: () => false },
        {
          path: "/layout",
          tag: "app-r5-layout",
          props: () => ({ section: "layout" }),
          children: [
            { path: "a", tag: "app-r5-leaf-a" },
            { path: "b", tag: "app-r5-leaf-b" },
          ],
        },
      ] as const),
    })
    await router.navigate("/layout/a")
    const leafA = outlet.querySelector("app-r5-leaf-a")
    sectionHook = () => {
      sectionHook = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/layout/b")).resolves.toBeNull()

    expect(connected).not.toHaveBeenCalled()
    expect(outlet.querySelector("app-r5-leaf-a")).toBe(leafA)
  })

  it("leaves prefetches and guards to a navigation that a navigationstart listener started", async () => {
    const outlet = setupOutlet()
    let finishTarget: (value: unknown) => void = () => {}
    const targetLoader = vi.fn(() => new Promise((resolve) => (finishTarget = resolve)))
    const startGuard = vi.fn(() => true)
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/start", tag: "app-r5-start", canEnter: startGuard },
        { path: "/target", tag: "app-r5-target", loader: targetLoader },
      ] as const),
    })
    const prefetch = router.prefetch("/target")
    let redirectOnce = true
    router.addEventListener("naos:navigationstart", () => {
      if (!redirectOnce) return
      redirectOnce = false
      void router.navigate("/target")
    })

    await expect(router.navigate("/start")).resolves.toBeNull()
    finishTarget({ ready: true })
    await prefetch
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/target"))

    expect(startGuard).not.toHaveBeenCalled()
    expect(targetLoader).toHaveBeenCalledTimes(1)
    expect(router.currentMatch?.data).toEqual({ ready: true })
  })

  it("sends no navigationerror when an actionerror listener already navigated away", async () => {
    const outlet = setupOutlet()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-r5-home" },
        {
          path: "/save",
          tag: "app-r5-save",
          action() {
            throw new Error("action failed")
          },
        },
      ] as const),
    })
    const navigationErrors = vi.fn()
    router.addEventListener("naos:navigationerror", navigationErrors)
    let recover = true
    router.addEventListener("naos:actionerror", () => {
      if (!recover) return
      recover = false
      void router.navigate("/home")
    })

    await expect(router.submit("/save", { formData: {}, method: "post" })).resolves.toBeNull()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/home"))

    expect(navigationErrors).not.toHaveBeenCalled()
  })
})

describe("review follow-ups, round 6", () => {
  function setupOutlet() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return outlet
  }

  function layoutElement() {
    const element = document.createElement("section")
    element.innerHTML = `<div data-naos-router-outlet></div>`
    return element
  }

  it("does not let a failed view-transition mount take back history after a newer commit", async () => {
    const transitionDocument = document as unknown as Omit<Document, "startViewTransition"> & {
      startViewTransition?: (callback: () => void) => { finished?: Promise<unknown> }
    }
    let finish: () => void = () => {}
    // No updateCallbackDone: the animation's `finished` is all there is.
    transitionDocument.startViewTransition = (callback) => {
      void Promise.resolve().then(callback)
      return { finished: new Promise((resolve) => (finish = () => resolve(undefined))) }
    }
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/home")
    let outletCalls = 0
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-r6-home" },
        {
          path: "/layout",
          createElement: layoutElement,
          outlet(element) {
            outletCalls += 1
            if (outletCalls === 1) throw new Error("outlet failed")
            return element.querySelector("[data-naos-router-outlet]")
          },
          children: [{ path: "leaf", tag: "app-r6-leaf", action: () => ({ saved: true }) }],
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    try {
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

      const failing = router.navigate("/layout/leaf", { viewTransition: true }).catch(() => null)
      await vi.waitFor(() => expect(outletCalls).toBe(1))
      const match = await router.submit("/layout/leaf", { formData: {}, method: "post" })
      finish()
      await failing

      expect(match?.actionData).toEqual({ saved: true })
      expect(outlet.querySelector("app-r6-leaf")).not.toBeNull()
      expect(platform.location.href).toBe("https://naos.test/layout/leaf")
    } finally {
      delete transitionDocument.startViewTransition
      router.stop()
    }
  })

  it("does not load route modules for a submission an actionstart listener replaced", async () => {
    const outlet = setupOutlet()
    const load = vi.fn()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/other", tag: "app-r6-other" },
        { path: "/save", tag: "app-r6-save", load, action: () => ({ saved: true }) },
      ] as const),
    })
    let replace = true
    router.addEventListener("naos:actionstart", () => {
      if (!replace) return
      replace = false
      void router.navigate("/other")
    })

    await expect(router.submit("/save", { formData: {}, method: "post" })).resolves.toBeNull()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/other"))

    expect(load).not.toHaveBeenCalled()
  })

  it("stops mounting when an outlet() resolver starts a newer navigation", async () => {
    const connected = vi.fn()
    class AppR6LeafB extends HTMLElement {
      connectedCallback() {
        connected()
      }
    }
    if (!customElements.get("app-r6-leaf-b")) customElements.define("app-r6-leaf-b", AppR6LeafB)
    const outlet = setupOutlet()
    let outletHook: () => void = () => {}
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/denied", tag: "app-r6-denied", canEnter: () => false },
        {
          path: "/layout",
          createElement: layoutElement,
          outlet(element) {
            outletHook()
            return element.querySelector("[data-naos-router-outlet]")
          },
          children: [
            { path: "a", tag: "app-r6-leaf-a" },
            { path: "b", tag: "app-r6-leaf-b" },
          ],
        },
      ] as const),
    })
    await router.navigate("/layout/a")
    const leafA = outlet.querySelector("app-r6-leaf-a")
    outletHook = () => {
      outletHook = () => {}
      void router.navigate("/denied")
    }

    await expect(router.navigate("/layout/b")).resolves.toBeNull()

    expect(connected).not.toHaveBeenCalled()
    expect(outlet.querySelector("app-r6-leaf-a")).toBe(leafA)
  })

  it("does not follow a redirect after an abort listener stopped the router", async () => {
    const outlet = setupOutlet()
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-r6-home" },
        { path: "/login", tag: "app-r6-login" },
        { path: "/guarded", tag: "app-r6-guarded", canEnter: () => "/login" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    router.addEventListener("naos:navigationabort", () => router.stop())

    await expect(router.navigate("/guarded")).resolves.toBeNull()
    await waitForRouterWork()

    expect(outlet.querySelector("app-r6-login")).toBeNull()
    expect(platform.location.href).toBe("https://naos.test/home")
  })
})

describe("URLs outside the app", () => {
  function setupItemsRouter(options: { readonly basePath?: string } = {}) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const base = options.basePath ?? ""
    const platform = setupPlatform(`https://naos.test${base}/`)
    const canEnter = vi.fn(() => true)
    const loader = vi.fn((): unknown => ({ item: true }))
    let loginGuard: () => boolean | string = () => true
    const errors = vi.fn()
    const router = createRouter({
      outlet,
      ...(options.basePath ? { basePath: options.basePath } : {}),
      routes: defineRoutes([
        { path: "/", tag: "app-outside-home" },
        { path: "/items/:id", tag: "app-outside-item", canEnter, loader },
        { path: "/login", tag: "app-outside-login", canEnter: () => loginGuard() },
        { path: "/save", tag: "app-outside-save", action: () => redirect("javascript:alert(1)") },
      ] as const),
      notFound: { tag: "app-outside-missing" },
      error: { tag: "app-outside-error" },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.addEventListener("naos:navigationerror", errors)
    return {
      canEnter,
      errors,
      loader,
      outlet,
      platform,
      router,
      setLoginGuard(guard: () => boolean | string) {
        loginGuard = guard
      },
    }
  }

  it("hands navigations to another origin to the browser without running local routes", async () => {
    const { canEnter, loader, platform, router } = setupItemsRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    for (const to of [
      "https://evil.example/items/1",
      "//evil.example/items/1",
      "/\\evil.example/items/1",
    ]) {
      await expect(router.navigate(to)).resolves.toBeNull()
    }
    await router.replace("https://evil.example/items/2")

    expect(canEnter).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
    expect(platform.documentNavigations).toEqual([
      { href: "https://evil.example/items/1", replace: false },
      { href: "https://evil.example/items/1", replace: false },
      { href: "https://evil.example/items/1", replace: false },
      { href: "https://evil.example/items/2", replace: true },
    ])
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    expect(router.match("https://evil.example/items/1")).toBeNull()
    router.stop()
  })

  it("supersedes a navigation in flight once, and lets its listeners stay in charge", async () => {
    const { loader, platform, router } = setupItemsRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const aborts: string[] = []
    router.addEventListener("naos:navigationabort", (event) => {
      aborts.push(
        (event as CustomEvent<{ navigation: { url: URL } }>).detail.navigation.url.pathname,
      )
    })

    // An abort listener that navigates somewhere else wins over the hand-off.
    let release = () => {}
    loader.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({}))))
    const slow = router.navigate("/items/1")
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1))
    let stay: Promise<unknown> = Promise.resolve()
    const listener = () => {
      stay = router.navigate("/login")
    }
    router.addEventListener("naos:navigationabort", listener, { once: true })
    await expect(router.navigate("https://external.example/")).resolves.toBeNull()
    release()
    await slow
    await stay

    expect(aborts).toEqual(["/items/1"])
    expect(platform.documentNavigations).toEqual([])
    expect(router.currentMatch?.url.pathname).toBe("/login")

    // Without such a listener, the in-flight navigation ends and the browser takes over.
    loader.mockImplementationOnce(() => new Promise(() => {}))
    void router.navigate("/items/2")
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2))
    await router.navigate("https://external.example/")
    expect(aborts).toEqual(["/items/1", "/items/2"])
    expect(platform.documentNavigations).toEqual([
      { href: "https://external.example/", replace: false },
    ])
    router.stop()
  })

  it("does not prefetch URLs on another origin", async () => {
    const { canEnter, loader, router } = setupItemsRouter()

    await router.prefetch("https://evil.example/items/1")

    expect(canEnter).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
  })

  it("follows a guard redirect to another origin with a document navigation", async () => {
    const { platform, router, setLoginGuard } = setupItemsRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    setLoginGuard(() => "https://sso.example.com/login")

    await expect(router.navigate("/login")).resolves.toBeNull()

    expect(platform.documentNavigations).toEqual([
      { href: "https://sso.example.com/login", replace: false },
    ])
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    router.stop()
  })

  it("refuses navigations and redirects to script and data URLs", async () => {
    const { errors, outlet, platform, router, setLoginGuard } = setupItemsRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    for (const to of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "\tjavascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
    ]) {
      await expect(router.navigate(to)).rejects.toThrow("refused")
    }

    setLoginGuard(() => "javascript:alert(1)")
    await router.navigate("/login")
    expect(errors).toHaveBeenCalledTimes(1)
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-outside-error")

    const actionErrors = vi.fn()
    router.addEventListener("naos:actionerror", actionErrors)
    await router.submit("/save", { formData: {}, method: "post" })
    expect(actionErrors).toHaveBeenCalledTimes(1)

    expect(platform.documentNavigations).toEqual([])
    router.stop()
  })

  it("does not post an action submission to another origin", async () => {
    const { platform, router } = setupItemsRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const starts = vi.fn()
    router.addEventListener("naos:navigationstart", starts)

    await expect(
      router.submit("https://evil.example/items/1", { formData: {}, method: "post" }),
    ).rejects.toThrow("same-origin")
    await router.submit("https://evil.example/search", { formData: { q: "a" }, method: "get" })

    expect(starts).not.toHaveBeenCalled()
    expect(platform.documentNavigations).toEqual([
      { href: "https://evil.example/search?q=a", replace: false },
    ])
    router.stop()
  })

  it("hands same-origin URLs outside basePath to the browser", async () => {
    const { canEnter, platform, router } = setupItemsRouter({ basePath: "/app" })
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    await expect(router.navigate(new URL("https://naos.test/items/1"))).resolves.toBeNull()
    await expect(router.navigate("//evil.example/items/1")).resolves.toBeNull()

    expect(canEnter).not.toHaveBeenCalled()
    expect(platform.documentNavigations).toEqual([
      { href: "https://naos.test/items/1", replace: false },
      { href: "https://evil.example/items/1", replace: false },
    ])
    router.stop()
  })
})

describe("malformed percent-encoding", () => {
  it("treats a param that doesn't decode as no match", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-decode-home" },
        { path: "/items/:id", tag: "app-decode-item" },
        { path: "/files/:path*", tag: "app-decode-files" },
      ] as const),
      notFound: { tag: "app-decode-missing" },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    expect(router.match("/items/%E0%A4%A")).toBeNull()
    expect(router.match("/files/a/%E0%A4%A")).toBeNull()
    expect(router.match("/items/%E0%A4%A4")?.params).toEqual({ id: "\u0924" })
    await expect(router.prefetch("/items/%E0%A4%A")).resolves.toBeUndefined()

    const match = await router.navigate("/items/%E0%A4%A")
    expect(match?.route.tag).toBe("app-decode-missing")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-decode-missing")
  })

  it("answers renderApp with a 404 like any unmatched URL instead of a URIError", async () => {
    class Cache {
      dehydrate() {
        return []
      }
      hydrate() {}
    }
    await expect(
      renderApp({
        request: new Request("https://app.test/items/%E0%A4%A"),
        Cache,
        routes: () => [{ path: "/items/:id", tag: "app-decode-item" }],
        render: () => "",
        expiresAt: Date.now() + 1000,
      }),
    ).rejects.toMatchObject({ name: "NaosRenderError", status: 404 })
  })
})

describe("href() with optional and wildcard params", () => {
  function setupHrefRouter(basePath?: string) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return createRouter({
      outlet,
      ...(basePath ? { basePath } : {}),
      routes: defineRoutes([
        { path: "/docs/:slug?", tag: "app-href-docs" },
        { path: "/files/:path*", tag: "app-href-files" },
        { path: "/items/:id", tag: "app-href-item" },
      ] as const),
    })
  }

  it("drops the modifiers and lets optional params be left out", () => {
    const router = setupHrefRouter()

    expect(router.href("/docs/:slug?", { slug: "intro" })).toBe("/docs/intro")
    expect(router.href("/docs/:slug?", { slug: "intro" }, { search: { a: 1 } })).toBe(
      "/docs/intro?a=1",
    )
    expect(router.href("/docs/:slug?")).toBe("/docs")
    expect(router.href("/docs/:slug?", {}, { search: { a: 1 } })).toBe("/docs?a=1")
    expect(router.href("/docs/:slug?", { slug: "" })).toBe("/docs")
    expect(router.href("/docs/:slug?", { slug: "a b/c" })).toBe("/docs/a%20b%2Fc")
    expect(router.href("/files/:path*", { path: "a/b c" })).toBe("/files/a/b%20c")
    expect(router.href("/files/:path*", {})).toBe("/files")
    expect(router.href("/files/:path*", { path: "../admin" })).toBe("/files/..%2Fadmin")
    expect(router.href("/files/:path*", { path: "/a/b" })).toBe("/files/a/b")
    expect(router.href("/files/:path*", { path: "/" })).toBe("/files")
    expect(router.href("/files/:path*", { path: "a/./b" })).toBe("/files/a%2F.%2Fb")
    expect(router.href("/docs/:slug?", { slug: "..." })).toBe("/docs/...")
    for (const path of [".", "..", "/..", "//."]) {
      expect(() => router.href("/files/:path*", { path })).toThrow("can't be")
    }
    expect(() => router.href("/items/:id", { id: ".." })).toThrow("can't be")
    expect(() => router.href("/items/:id", { id: "" })).toThrow('Missing route param "id"')
    // A required param is still required.
    expect(() => router.href("/items/:id", {} as { id: string })).toThrow(
      'Missing route param "id"',
    )
  })

  it("builds hrefs that match their own route", () => {
    const router = setupHrefRouter()

    expect(router.match(router.href("/docs/:slug?"))?.route.path).toBe("/docs/:slug?")
    expect(router.match(router.href("/docs/:slug?", { slug: "intro" }))?.params).toEqual({
      slug: "intro",
    })
    expect(router.match(router.href("/files/:path*", { path: "a/b" }))?.params).toEqual({
      path: "a/b",
    })
  })
})

describe("basePath", () => {
  function setupBaseRouter() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/app/")
    const router = createRouter({
      outlet,
      basePath: "/app",
      routes: defineRoutes([
        { path: "/", tag: "app-base-home" },
        { path: "/items/:id", tag: "app-base-item" },
      ] as const),
      notFound: { tag: "app-base-missing" },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { outlet, platform, router }
  }

  it("accepts both app paths and the hrefs href() returns", async () => {
    const { outlet, platform, router } = setupBaseRouter()
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    const href = router.href("/items/:id", { id: 7 }, { search: { tab: "a" } })
    expect(href).toBe("/app/items/7?tab=a")
    expect(router.match(href)?.params).toEqual({ id: "7" })
    expect(router.match("/items/7")?.params).toEqual({ id: "7" })
    expect(router.match("/app")?.route.path).toBe("/")

    await router.navigate(href)
    expect(platform.location.href).toBe("https://naos.test/app/items/7?tab=a")
    expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-base-item")

    await router.navigate("/items/8")
    expect(platform.location.href).toBe("https://naos.test/app/items/8")
    expect(platform.entries().paths).toEqual(["/app/", "/app/items/7", "/app/items/8"])
    router.stop()
  })
})

describe("query and hash of navigation targets", () => {
  it("keeps trailing slashes in the query and hash, with and without basePath", async () => {
    for (const base of ["", "/app"]) {
      document.body.innerHTML = `<main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      if (!outlet) throw new Error("Missing test outlet.")
      const platform = setupPlatform(`https://naos.test${base}/`)
      const router = createRouter({
        outlet,
        ...(base ? { basePath: base } : {}),
        routes: defineRoutes([
          { path: "/", tag: "app-query-home" },
          { path: "/login", tag: "app-query-login" },
          { path: "/docs/", tag: "app-query-docs" },
          { path: "/account", tag: "app-query-account", canEnter: () => "/login?next=/dashboard/" },
        ] as const),
        ...({ platform: platform.routerPlatform } as { platform: unknown }),
      })
      router.start()
      await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

      await router.navigate("/login?next=/")
      expect(platform.location.href).toBe(`https://naos.test${base}/login?next=/`)
      await router.navigate("/docs/#section/")
      expect(platform.location.href).toBe(`https://naos.test${base}/docs#section/`)
      await router.navigate("/account")
      expect(platform.location.href).toBe(`https://naos.test${base}/login?next=/dashboard/`)
      expect(router.currentMatch?.route.path).toBe("/login")
      router.stop()
    }
  })
})

describe("links that go nowhere new", () => {
  function setupLinkRouter(links: string) {
    document.body.innerHTML = `<nav>${links}</nav><main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    // Anchors resolve against the document URL, so history starts there.
    const platform = setupPlatform(new URL("/", window.location.href).href)
    const loader = vi.fn(() => ({}))
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/", tag: "app-link-home", loader },
        { path: "/other", tag: "app-link-other" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { loader, outlet, platform, router }
  }

  function click(element: Element | null): MouseEvent {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    element?.dispatchEvent(event)
    return event
  }

  it("leaves anchors without an href alone", async () => {
    const { loader, platform, router } = setupLinkRouter(`<a class="menu-toggle">Menu</a>`)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const starts = vi.fn()
    router.addEventListener("naos:navigationstart", starts)

    for (let index = 0; index < 3; index += 1) {
      expect(click(document.querySelector(".menu-toggle")).defaultPrevented).toBe(false)
    }
    await waitForRouterWork()

    expect(starts).not.toHaveBeenCalled()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    router.stop()
  })

  it("replaces the entry for a link or navigation to the current URL", async () => {
    const { platform, router } = setupLinkRouter(`<a href="/" data-home>Home</a>`)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    for (let index = 0; index < 3; index += 1) {
      const commit = new Promise((resolve) =>
        router.addEventListener("naos:navigationcommit", resolve, { once: true }),
      )
      expect(click(document.querySelector("[data-home]")).defaultPrevented).toBe(true)
      await commit
    }
    await router.navigate("/")
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })

    await router.navigate("/other")
    await router.navigate("/other")
    expect(platform.entries()).toEqual({ index: 1, paths: ["/", "/other"] })
    router.stop()
  })

  it("leaves a link whose href doesn't parse to the browser", async () => {
    const { platform, router } = setupLinkRouter(`<a href="http://[" data-bad>Bad</a>`)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())

    expect(click(document.querySelector("[data-bad]")).defaultPrevented).toBe(false)
    expect(platform.entries()).toEqual({ index: 0, paths: ["/"] })
    router.stop()
  })
})

describe("scroll positions across documents (#417)", () => {
  function memoryStorage() {
    const items = new Map<string, string>()
    return {
      items,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    }
  }

  function setupScrollRouter(platform: TestPlatform, bLoader?: () => unknown) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    return createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-persist-a" },
        { path: "/b", tag: "app-persist-b", ...(bLoader ? { loader: bLoader } : {}) },
        { path: "/c", tag: "app-persist-c" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
  }

  it("restores the position after a reload and on Back to entries from before it", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const first = setupScrollRouter(platform)
    first.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 128 })
    await first.navigate("/b")
    platform.setScroll({ x: 0, y: 2000 })
    // Reload: the old document unloads, a new one starts on the same entry.
    platform.dispatchPageHide()
    first.stop()
    platform.setScroll({ x: 0, y: 0 })

    const second = setupScrollRouter(platform)
    second.start()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/b"))
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })

    // A new entry for /a must not take over the key of the older /a entry.
    await second.navigate("/a")
    platform.setScroll({ x: 0, y: 50 })
    platform.history.back()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/b"))
    platform.history.back()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/a"))
    expect(platform.entries()).toEqual({ index: 0, paths: ["/a", "/b", "/a"] })
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 128 })
    second.stop()
  })

  it("keeps the stored position when the reloaded page is left before it committed", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const first = setupScrollRouter(platform)
    first.start()
    await waitForRouterWork()
    await first.navigate("/b")
    platform.setScroll({ x: 0, y: 2000 })
    platform.dispatchPageHide()
    first.stop()
    platform.setScroll({ x: 0, y: 0 })

    let release = () => {}
    let hold = true
    const second = setupScrollRouter(platform, () =>
      hold ? new Promise<void>((resolve) => (release = resolve)) : undefined,
    )
    second.start()
    await waitForRouterWork()
    // The user leaves before /b's loader finished, then comes back.
    await second.navigate("/c")
    hold = false
    release()
    platform.history.back()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/b"))
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })
    second.stop()
  })

  it("keeps the current position across stop() and start()", async () => {
    const platform = setupPlatform("https://naos.test/a")
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 200 })
    await router.navigate("/b")
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))
    platform.setScroll({ x: 0, y: 900 })

    router.stop()
    router.start()
    await waitForRouterWork()

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 900 })
    router.stop()
  })

  it("restores an entry a native fragment link created after a reload", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const first = setupScrollRouter(platform)
    first.start()
    await waitForRouterWork()
    // A fragment link the router leaves to the browser: no router state.
    platform.history.pushState(null, "", "/a#details")
    platform.setScroll({ x: 0, y: 1500 })
    platform.dispatchPageHide()
    first.stop()
    platform.setScroll({ x: 0, y: 0 })

    const second = setupScrollRouter(platform)
    second.start()
    await vi.waitFor(() => expect(second.currentMatch).not.toBeNull())
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 1500 })
    second.stop()
  })

  it("restores the position stop() saved even when the page scrolled while stopped", async () => {
    const platform = setupPlatform("https://naos.test/a")
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 900 })
    router.stop()
    platform.setScroll({ x: 0, y: 0 })

    router.start()
    await waitForRouterWork()

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 900 })
    router.stop()
  })

  it("gives a fragment entry a key when stop() saves its position", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const first = setupScrollRouter(platform)
    first.start()
    await waitForRouterWork()
    platform.history.pushState(null, "", "/a#details")
    platform.setScroll({ x: 0, y: 1500 })
    first.stop()
    platform.setScroll({ x: 0, y: 0 })

    const second = setupScrollRouter(platform)
    second.start()
    await vi.waitFor(() => expect(second.currentMatch).not.toBeNull())
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 1500 })
    second.stop()
  })

  it("keeps the mounted view's key when pagehide fires while an error route loads", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    let failLoad = (_error: Error) => {}
    const platform = setupPlatform("https://naos.test/a", { storage: memoryStorage() })
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-persist-a" },
        { path: "/c", tag: "app-persist-c" },
        // No child outlet: the mount fails after history moved to /broken.
        {
          path: "/broken",
          tag: "app-persist-b",
          children: [{ path: "/", tag: "app-persist-c" }],
        },
      ] as const),
      error: {
        tag: "app-persist-error",
        load: () => new Promise<void>((_resolve, reject) => (failLoad = reject)),
      },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 400 })

    const failing = router.navigate("/broken")
    await vi.waitFor(() => expect(platform.location.href).toBe("https://naos.test/broken"))
    platform.dispatchPageHide()
    failLoad(new Error("error view failed to load"))
    await expect(failing).rejects.toThrow("error view failed to load")

    platform.setScroll({ x: 0, y: 700 })
    await router.navigate("/c")
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 700 })
    router.stop()
  })

  it("keeps the stored position when a commit listener of the reload navigates", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const first = setupScrollRouter(platform)
    first.start()
    await waitForRouterWork()
    await first.navigate("/b")
    platform.setScroll({ x: 0, y: 2000 })
    platform.dispatchPageHide()
    first.stop()
    platform.setScroll({ x: 0, y: 0 })

    const second = setupScrollRouter(platform)
    second.addEventListener("naos:navigationcommit", () => void second.navigate("/c"), {
      once: true,
    })
    second.start()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/c"))
    platform.history.back()
    await vi.waitFor(() => expect(second.currentMatch?.url.pathname).toBe("/b"))
    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })
    second.stop()
  })

  it("doesn't save the old page's position for the new entry when a commit listener stops", async () => {
    const platform = setupPlatform("https://naos.test/a")
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 100 })
    await router.navigate("/b")
    platform.setScroll({ x: 0, y: 600 })
    router.addEventListener("naos:navigationcommit", () => router.stop(), { once: true })

    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 100 })
  })

  it("keeps the previous entry's position when a commit listener navigates (#501)", async () => {
    const platform = setupPlatform("https://naos.test/a")
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 2000 })
    router.addEventListener(
      "naos:navigationcommit",
      () => {
        // The shorter /b view clamped the scroll position before its restore.
        platform.setScroll({ x: 0, y: 0 })
        void router.navigate("/c")
      },
      { once: true },
    )

    await router.navigate("/b")
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/c"))
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/b"))
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })
    router.stop()
  })

  it.each(["stop", "pagehide"] as const)(
    "keeps the previous entry's position when %s runs before the commit's scroll restore (#501)",
    async (leave) => {
      const platform = setupPlatform("https://naos.test/a")
      const router = setupScrollRouter(platform)
      router.start()
      await waitForRouterWork()
      platform.setScroll({ x: 0, y: 2000 })
      router.addEventListener(
        "naos:navigationcommit",
        () => {
          platform.setScroll({ x: 0, y: 0 })
          if (leave === "stop") router.stop()
          else platform.dispatchPageHide()
        },
        { once: true },
      )

      await router.navigate("/b")
      if (leave === "stop") {
        router.start()
        await waitForRouterWork()
      }
      platform.history.back()
      await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))

      expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })
      router.stop()
    },
  )

  it("saves the new view's position when its focus target navigates (#501)", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/a")
    let leaveOnFocus = false
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-persist-a" },
        {
          path: "/b",
          tag: "app-persist-b",
          focusTarget: () => {
            if (leaveOnFocus) {
              leaveOnFocus = false
              void router.navigate("/c")
            }
            return null
          },
        },
        { path: "/c", tag: "app-persist-c" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 1200 })
    leaveOnFocus = true

    // No scroll reset: /b keeps 1200, and its focus target leaves for /c.
    await router.navigate("/b", { scroll: false })
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/c"))
    platform.setScroll({ x: 0, y: 0 })
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/b"))

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 1200 })
    router.stop()
  })

  it("keeps the previous entry's position when the new view's connectedCallback navigates (#501)", async () => {
    let onConnect = () => {}
    if (!customElements.get("app-persist-connect")) {
      customElements.define(
        "app-persist-connect",
        class extends HTMLElement {
          connectedCallback() {
            onConnect()
          }
        },
      )
    }
    const platform = setupPlatform("https://naos.test/a")
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-persist-a" },
        { path: "/b", tag: "app-persist-connect" },
        { path: "/c", tag: "app-persist-c" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 2000 })
    onConnect = () => {
      onConnect = () => {}
      // The old view is gone and the scroll position clamped.
      platform.setScroll({ x: 0, y: 0 })
      void router.navigate("/c")
    }

    await router.navigate("/b")
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/c"))
    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/a"))

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 2000 })
    router.stop()
  })

  it("keeps saves paused for a restart that a focus target started (#501)", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/a")
    let restartOnFocus = false
    let holdLoader = false
    let release = () => {}
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-persist-a" },
        {
          path: "/b",
          tag: "app-persist-b",
          loader: () =>
            holdLoader ? new Promise<void>((resolve) => (release = resolve)) : undefined,
          focusTarget: () => {
            if (restartOnFocus) {
              restartOnFocus = false
              holdLoader = true
              router.stop()
              router.start()
            }
            return null
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 1200 })
    restartOnFocus = true

    await router.navigate("/b", { scroll: false })
    // The restarted router still loads /b; the page jumps and unloads meanwhile.
    platform.setScroll({ x: 0, y: 0 })
    platform.dispatchPageHide()
    holdLoader = false
    release()
    await waitForRouterWork()

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 1200 })
    router.stop()
  })

  it("keeps saves paused for a restart that a commit listener started (#501)", async () => {
    let holdLoader = false
    let release = () => {}
    const platform = setupPlatform("https://naos.test/a")
    const router = setupScrollRouter(platform, () =>
      holdLoader ? new Promise<void>((resolve) => (release = resolve)) : undefined,
    )
    router.start()
    await waitForRouterWork()
    await router.navigate("/b")
    platform.setScroll({ x: 0, y: 1200 })
    await router.navigate("/c")
    router.addEventListener(
      "naos:navigationcommit",
      () => {
        holdLoader = true
        router.stop()
        router.start()
      },
      { once: true },
    )

    platform.history.back()
    await vi.waitFor(() => expect(router.currentMatch?.url.pathname).toBe("/b"))
    // The restarted router still loads /b; the page jumps and unloads meanwhile.
    platform.setScroll({ x: 0, y: 0 })
    platform.dispatchPageHide()
    holdLoader = false
    release()
    await waitForRouterWork()

    expect(platform.scrollToCalls.at(-1)).toEqual({ x: 0, y: 1200 })
    router.stop()
  })

  it("leaves a first visit where it is", async () => {
    const platform = setupPlatform("https://naos.test/a", { storage: memoryStorage() })
    const router = setupScrollRouter(platform)
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    expect(platform.scrollToCalls).toHaveLength(0)
    router.stop()
  })

  it("keeps navigating when storage refuses writes", async () => {
    const platform = setupPlatform("https://naos.test/a", {
      storage: {
        getItem: () => "not json",
        setItem: () => {
          throw new DOMException("Quota exceeded", "QuotaExceededError")
        },
      },
    })
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    await expect(router.navigate("/b")).resolves.not.toBeNull()
    platform.dispatchPageHide()
    router.stop()
  })

  it("remembers a bounded number of history entries (#428)", async () => {
    const storage = memoryStorage()
    const platform = setupPlatform("https://naos.test/a", { storage })
    const router = setupScrollRouter(platform)
    router.start()
    await waitForRouterWork()
    for (let index = 0; index < 205; index += 1) {
      await router.navigate(`/${index % 2 ? "a" : "b"}?step=${index}`)
    }
    platform.dispatchPageHide()
    const stored = JSON.parse(storage.getItem("naos-router:scroll-positions") ?? "[]")
    expect(stored).toHaveLength(200)
    router.stop()
  })
})

describe("prefetched data and reload() (#418)", () => {
  function setupTodosRouter() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const server = { todos: ["a"] }
    const loader = vi.fn(() => [...server.todos])
    const otherLoader = vi.fn(() => "other")
    const platform = setupPlatform("https://naos.test/todos")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/todos", tag: "app-reload-todos", loader },
        { path: "/other", tag: "app-reload-other", loader: otherLoader },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { loader, otherLoader, router, server }
  }

  it("runs the loader again instead of using data prefetched for the current URL", async () => {
    const { loader, router, server } = setupTodosRouter()
    await router.navigate("/todos")
    await router.prefetch("/todos")
    server.todos.push("b")

    const match = await router.reload()

    expect(match?.data).toEqual(["a", "b"])
    expect(loader).toHaveBeenCalledTimes(3)
  })

  it("drops data prefetched for other URLs too", async () => {
    const { otherLoader, router } = setupTodosRouter()
    await router.navigate("/todos")
    await router.prefetch("/other")
    await router.reload()

    await router.navigate("/other")
    expect(otherLoader).toHaveBeenCalledTimes(2)
  })
})

describe("lazy error routes (#424)", () => {
  function setupErrorRouter(load: () => Promise<void>) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-lazy-error-home" },
        {
          path: "/fail",
          tag: "app-lazy-error-fail",
          loader: () => {
            throw new Error("loader failed")
          },
        },
      ] as const),
      error: { tag: "app-lazy-error-view", load },
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    return { outlet, platform, router }
  }

  it("loads the error route's module before mounting it", async () => {
    class AppLazyErrorView extends HTMLElement {}
    const load = vi.fn(async () => {
      if (!customElements.get("app-lazy-error-view")) {
        customElements.define("app-lazy-error-view", AppLazyErrorView)
      }
    })
    const { outlet, router } = setupErrorRouter(load)
    router.start()
    await waitForRouterWork()

    const match = await router.navigate("/fail")

    expect(load).toHaveBeenCalledTimes(1)
    expect(match?.route.tag).toBe("app-lazy-error-view")
    expect(outlet.firstElementChild).toBeInstanceOf(AppLazyErrorView)
    router.stop()
  })

  it("keeps the old view and URL when the error route's module fails to load", async () => {
    const { outlet, platform, router } = setupErrorRouter(async () => {
      throw new Error("error view failed to load")
    })
    router.start()
    await vi.waitFor(() => expect(router.currentMatch).not.toBeNull())
    const home = outlet.firstElementChild

    await expect(router.navigate("/fail")).rejects.toThrow("error view failed to load")

    expect(outlet.firstElementChild).toBe(home)
    expect(platform.location.href).toBe("https://naos.test/home")
    router.stop()
  })
})

describe("focus targets in shadow roots (#425)", () => {
  it("finds the heading, main and focusTarget inside the route's open shadow roots", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    class AppShadowHeading extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML =
          `<section><h1>Orders</h1><app-shadow-card></app-shadow-card></section>`
      }
    }
    class AppShadowMain extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML = `<main><p>Body</p></main>`
      }
    }
    class AppShadowCard extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML = `<button data-save>Save</button>`
      }
    }
    for (const [tag, element] of [
      ["app-shadow-heading", AppShadowHeading],
      ["app-shadow-main", AppShadowMain],
      ["app-shadow-card", AppShadowCard],
    ] as const) {
      if (!customElements.get(tag)) customElements.define(tag, element)
    }
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform()
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/heading", tag: "app-shadow-heading" },
        { path: "/main", tag: "app-shadow-main" },
        { path: "/save", tag: "app-shadow-heading", focusTarget: "[data-save]" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const routeShadow = () => outlet.firstElementChild?.shadowRoot

    await router.navigate("/heading")
    expect(routeShadow()?.activeElement?.tagName.toLowerCase()).toBe("h1")

    await router.navigate("/main")
    expect(routeShadow()?.activeElement?.tagName.toLowerCase()).toBe("main")

    await router.navigate("/save")
    const card = routeShadow()?.querySelector("app-shadow-card")
    expect(card?.shadowRoot?.activeElement?.hasAttribute("data-save")).toBe(true)
  })
})

describe("active links with a query (#428)", () => {
  it("marks an exact link with a query current only while the URL has that query", async () => {
    document.body.innerHTML = `
      <nav>
        <a href="/orders" data-all>All</a>
        <a href="/orders?status=open" data-open>Open</a>
        <a href="/orders?status=closed" data-closed>Closed</a>
      </nav>
      <main data-outlet></main>
    `
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform()
    const router = createRouter({
      outlet,
      routes: defineRoutes([{ path: "/orders", tag: "app-active-orders" }] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const current = (selector: string) =>
      document.querySelector(selector)?.getAttribute("aria-current") ?? null

    await router.navigate("/orders?status=open&page=2")
    expect(current("[data-all]")).toBe("page")
    expect(current("[data-open]")).toBe("page")
    expect(current("[data-closed]")).toBeNull()

    await router.navigate("/orders?status=closed")
    expect(current("[data-open]")).toBeNull()
    expect(current("[data-closed]")).toBe("page")
  })
})

describe("view transitions that end without committing (#485)", () => {
  type ShimDocument = Omit<Document, "startViewTransition"> & {
    startViewTransition?: (callback: () => void) => {
      finished?: Promise<unknown>
      updateCallbackDone?: Promise<unknown>
      skipTransition?: () => void
    }
  }
  const shimDocument = () => document as unknown as ShimDocument

  function setupTransitionRouter() {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/home")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/home", tag: "app-vt-end-home" },
        { path: "/next", tag: "app-vt-end-next" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
    const ends = vi.fn()
    router.addEventListener("naos:viewtransitionend", ends)
    return { ends, outlet, platform, router }
  }

  it("skips the transition and ends at once when superseded before its update ran", async () => {
    let runCallback = () => {}
    const skipTransition = vi.fn()
    const startViewTransition = vi.fn((callback: () => void) => {
      const updateCallbackDone = new Promise<void>((resolve) => {
        runCallback = () => {
          callback()
          resolve()
        }
      })
      // The animation never finishes on its own.
      return { finished: new Promise(() => {}), updateCallbackDone, skipTransition }
    })
    shimDocument().startViewTransition = startViewTransition
    const { ends, outlet, router } = setupTransitionRouter()
    try {
      router.start()
      await waitForRouterWork()
      let settled = false
      const pending = router.navigate("/next", { viewTransition: true }).finally(() => {
        settled = true
      })
      await vi.waitFor(() => expect(startViewTransition).toHaveBeenCalledTimes(1))

      await router.navigate("/home")
      runCallback()

      await vi.waitFor(() => expect(settled).toBe(true))
      await expect(pending).resolves.toBeNull()
      expect(skipTransition).toHaveBeenCalledTimes(1)
      expect(router.activeViewTransition).toBeNull()
      expect(ends).toHaveBeenCalledTimes(1)
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-vt-end-home")
    } finally {
      delete shimDocument().startViewTransition
      router.stop()
    }
  })

  it("waits for the update callback of a shim without updateCallbackDone or finished", async () => {
    shimDocument().startViewTransition = (callback) => {
      setTimeout(callback, 0)
      return {}
    }
    const { ends, outlet, router } = setupTransitionRouter()
    try {
      router.start()
      await waitForRouterWork()

      const match = await router.navigate("/next", { viewTransition: true })

      expect(match?.url.pathname).toBe("/next")
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-vt-end-next")
      expect(ends).toHaveBeenCalledTimes(1)
    } finally {
      delete shimDocument().startViewTransition
      router.stop()
    }
  })

  it("doesn't mount from an update callback that runs after the navigation gave up", async () => {
    let runCallback = () => {}
    shimDocument().startViewTransition = (callback) => {
      runCallback = callback
      // A shim whose animation fails before the DOM update ran.
      return { finished: Promise.reject(new Error("skipped")) }
    }
    const { outlet, platform, router } = setupTransitionRouter()
    try {
      router.start()
      await waitForRouterWork()

      await expect(router.navigate("/next", { viewTransition: true })).resolves.toBeNull()
      runCallback()

      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-vt-end-home")
      expect(router.currentMatch?.url.pathname).toBe("/home")
      expect(platform.location.href).toBe("https://naos.test/home")
    } finally {
      delete shimDocument().startViewTransition
      router.stop()
    }
  })

  it("starts no transition when a viewtransitionstart listener ended the navigation", async () => {
    const startViewTransition = vi.fn((callback: () => void) => {
      callback()
      return { finished: Promise.resolve(), updateCallbackDone: Promise.resolve() }
    })
    shimDocument().startViewTransition = startViewTransition
    const { ends, outlet, platform, router } = setupTransitionRouter()
    try {
      router.start()
      await waitForRouterWork()
      router.addEventListener("naos:viewtransitionstart", () => router.stop(), { once: true })

      await expect(router.navigate("/next", { viewTransition: true })).resolves.toBeNull()

      expect(startViewTransition).not.toHaveBeenCalled()
      expect(ends).toHaveBeenCalledTimes(1)
      expect(outlet.firstElementChild?.tagName.toLowerCase()).toBe("app-vt-end-home")
      expect(platform.location.href).toBe("https://naos.test/home")
    } finally {
      delete shimDocument().startViewTransition
      router.stop()
    }
  })
})

describe("router performance optimizations (#543)", () => {
  it("runs route load() and loader() in parallel on navigate while preserving call-start order", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const events: string[] = []
    let resolveLoad = () => {}
    let resolveLoader = (_value: { ok: boolean }) => {}
    const loadGate = new Promise<void>((resolve) => {
      resolveLoad = resolve
    })
    const loaderGate = new Promise<{ ok: boolean }>((resolve) => {
      resolveLoader = resolve
    })

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/parallel",
          tag: "app-parallel-view",
          load() {
            events.push("load:start")
            return loadGate.then(() => {
              events.push("load:end")
            })
          },
          loader() {
            events.push("loader:start")
            return loaderGate.then((value) => {
              events.push("loader:end")
              return value
            })
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const pending = router.navigate("/parallel")
    // Both started synchronously in load-before-loader order before load resolved.
    expect(events).toEqual(["load:start", "loader:start"])

    resolveLoader({ ok: true })
    await waitForRouterWork()
    expect(events).toEqual(["load:start", "loader:start", "loader:end"])

    resolveLoad()
    const match = await pending
    expect(match?.data).toEqual({ ok: true })
    expect(events).toEqual(["load:start", "loader:start", "loader:end", "load:end"])
  })

  it("aborts the loader signal and dispatches navigationerror when load() rejects during navigate", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    let rejectLoad = (_error: Error) => {}
    let navSignal: AbortSignal | null = null
    let reqSignal: AbortSignal | null = null
    const loaderAborted = vi.fn()

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/broken-chunk",
          tag: "app-broken-chunk",
          load: () =>
            new Promise<void>((_resolve, reject) => {
              rejectLoad = reject
            }),
          loader({ navigation, request }) {
            navSignal = navigation.signal
            reqSignal = request.signal
            return new Promise<string>((_resolve, reject) => {
              navigation.signal.addEventListener(
                "abort",
                () => {
                  loaderAborted()
                  reject(new Error("loader aborted"))
                },
                { once: true },
              )
            })
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const navErrors = vi.fn()
    router.addEventListener("naos:navigationerror", navErrors)

    const pending = router.navigate("/broken-chunk")
    expect(navSignal).not.toBeNull()
    expect(navSignal!.aborted).toBe(false)
    expect(reqSignal!.aborted).toBe(false)

    rejectLoad(new Error("chunk failed"))
    await expect(pending).rejects.toThrow("chunk failed")
    expect(navSignal!.aborted).toBe(true)
    expect(reqSignal!.aborted).toBe(true)
    expect(loaderAborted).toHaveBeenCalledTimes(1)
    expect(navErrors).toHaveBeenCalledTimes(1)
  })

  it("runs load() and loader() concurrently during prefetch and aborts loader when load() rejects", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const starts: string[] = []
    let rejectLoad = (_error: Error) => {}
    const signals: { loader?: AbortSignal } = {}

    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/prefetch-fail",
          tag: "app-prefetch-fail",
          load() {
            starts.push("load")
            return new Promise<void>((_resolve, reject) => {
              rejectLoad = reject
            })
          },
          loader({ navigation }) {
            starts.push("loader")
            signals.loader = navigation.signal
            return new Promise<string>((_resolve, reject) => {
              navigation.signal.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true,
              })
            })
          },
        },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const prefetching = router.prefetch("/prefetch-fail")
    expect(starts).toEqual(["load", "loader"])
    expect(signals.loader?.aborted).toBe(false)

    rejectLoad(new Error("prefetch chunk failed"))
    await expect(prefetching).rejects.toThrow("prefetch chunk failed")
    expect(signals.loader?.aborted).toBe(true)
  })

  it("runs load() and loader() concurrently in renderApp and aborts loader when load() rejects", async () => {
    class MemoryCache {
      dehydrate(): ReadonlyArray<readonly [string, unknown]> {
        return []
      }
      hydrate(): void {}
    }

    const starts: string[] = []
    let resolveLoad = () => {}
    let resolveLoader = (_value: string) => {}
    const renderPromise = renderApp({
      request: new Request("https://naos.test/ssr-parallel"),
      Cache: MemoryCache,
      routes: () => [
        {
          path: "/ssr-parallel",
          tag: "app-ssr-parallel",
          load() {
            starts.push("load")
            return new Promise<void>((resolve) => {
              resolveLoad = resolve
            })
          },
          loader() {
            starts.push("loader")
            return new Promise<string>((resolve) => {
              resolveLoader = resolve
            })
          },
        },
      ],
      render: ({ data }) => `<app-ssr-parallel>${String(data)}</app-ssr-parallel>`,
      expiresAt: Date.now() + 60_000,
    })

    await waitForRouterWork()
    expect(starts).toEqual(["load", "loader"])
    resolveLoader("loaded")
    resolveLoad()
    const rendered = await renderPromise
    expect(rendered.snapshot.data).toBe("loaded")

    let rejectSsrLoad = (_error: Error) => {}
    const ssrSignals: { loader?: AbortSignal } = {}
    const failingRender = renderApp({
      request: new Request("https://naos.test/ssr-fail"),
      Cache: MemoryCache,
      routes: () => [
        {
          path: "/ssr-fail",
          tag: "app-ssr-fail",
          load: () =>
            new Promise<void>((_resolve, reject) => {
              rejectSsrLoad = reject
            }),
          loader({ navigation }) {
            ssrSignals.loader = navigation.signal
            return new Promise<string>((_resolve, reject) => {
              navigation.signal.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true,
              })
            })
          },
        },
      ],
      render: () => "<app-ssr-fail></app-ssr-fail>",
      expiresAt: Date.now() + 60_000,
    })

    await waitForRouterWork()
    expect(ssrSignals.loader?.aborted).toBe(false)
    rejectSsrLoad(new Error("ssr chunk failed"))
    await expect(failingRender).rejects.toThrow("ssr chunk failed")
    expect(ssrSignals.loader?.aborted).toBe(true)
  })

  it("discovers built-in element open shadow roots and lets go of detached ones", async () => {
    const qsaSpy = vi.spyOn(Element.prototype, "querySelectorAll")
    const docQsaSpy = vi.spyOn(Document.prototype, "querySelectorAll")

    try {
      document.body.innerHTML = `<main data-outlet></main>`
      const outlet = document.querySelector("[data-outlet]")
      if (!outlet) throw new Error("Missing test outlet.")

      // Built-in <div> with imperative attachShadow (not a hyphenated custom element).
      const host = document.createElement("div")
      const shadow = host.attachShadow({ mode: "open" })
      shadow.innerHTML = `<form data-naos-action action="https://naos.test/builtin" method="post"><button>Go</button></form>`
      const listen = vi.spyOn(shadow, "addEventListener")
      const unlisten = vi.spyOn(shadow, "removeEventListener")
      document.body.append(host)

      const action = vi.fn(() => ({ ok: true }))
      const platform = setupPlatform("https://naos.test/")
      const router = createRouter({
        outlet,
        routes: defineRoutes([
          { path: "/builtin", tag: "app-builtin-shadow", action },
          { path: "*", tag: "app-builtin-fallback" },
        ] as const),
        ...({ platform: platform.routerPlatform } as { platform: unknown }),
      })
      router.start()
      try {
        await waitForRouterWork()

        // Built-in element shadow root was discovered without wildcard scans.
        expect(listen).toHaveBeenCalledWith("submit", expect.any(Function))
        expect(qsaSpy.mock.calls.some(([sel]) => sel === "*")).toBe(false)
        expect(docQsaSpy.mock.calls.some(([sel]) => sel === "*")).toBe(false)

        // Form inside built-in element's shadow root is intercepted.
        const form = shadow.querySelector("form")!
        const submitEvent = new SubmitEvent("submit", { bubbles: true, cancelable: true })
        form.dispatchEvent(submitEvent)
        expect(submitEvent.defaultPrevented).toBe(true)
        await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))

        // Removing the host lets go of its shadow root.
        host.remove()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(unlisten).toHaveBeenCalledWith("submit", expect.any(Function))

        // Re-attaching a pooled host restores form handling and watches for new components inside.
        document.body.append(host)
        await new Promise((resolve) => setTimeout(resolve, 0))
        const nested = document.createElement("div")
        const nestedListen = vi.spyOn(nested.attachShadow({ mode: "open" }), "addEventListener")
        shadow.append(nested)
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(nestedListen).toHaveBeenCalledWith("submit", expect.any(Function))
        form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))
        await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(2))
      } finally {
        router.stop()
      }
    } finally {
      qsaSpy.mockRestore()
      docQsaSpy.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it("updates active links incrementally without touching unchanged inactive anchors", async () => {
    document.body.innerHTML = `
      <nav>
        <a href="/a" data-a>A</a>
        <a href="/b" data-b>B</a>
        <a href="/idle-1" data-idle-1>Idle 1</a>
        <a href="/idle-2" data-idle-2>Idle 2</a>
      </nav>
      <main data-outlet></main>
    `
    const outlet = document.querySelector("[data-outlet]")
    const linkA = document.querySelector<HTMLAnchorElement>("[data-a]")
    const linkB = document.querySelector<HTMLAnchorElement>("[data-b]")
    const idle1 = document.querySelector<HTMLAnchorElement>("[data-idle-1]")
    const idle2 = document.querySelector<HTMLAnchorElement>("[data-idle-2]")
    if (!outlet || !linkA || !linkB || !idle1 || !idle2) {
      throw new Error("Missing active-link test setup.")
    }

    const platform = setupPlatform("https://naos.test/a")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-inc-a" },
        { path: "/b", tag: "app-inc-b" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    await router.navigate("/a")
    expect(linkA.hasAttribute("data-active")).toBe(true)
    expect(linkA.getAttribute("aria-current")).toBe("page")
    expect(linkB.hasAttribute("data-active")).toBe(false)

    const idle1Remove = vi.spyOn(idle1, "removeAttribute")
    const idle2Remove = vi.spyOn(idle2, "removeAttribute")
    const idle1Set = vi.spyOn(idle1, "setAttribute")
    const idle2Set = vi.spyOn(idle2, "setAttribute")

    await router.navigate("/b")
    expect(linkA.hasAttribute("data-active")).toBe(false)
    expect(linkA.getAttribute("aria-current")).toBeNull()
    expect(linkB.hasAttribute("data-active")).toBe(true)
    expect(linkB.getAttribute("aria-current")).toBe("page")
    expect(idle1Remove).not.toHaveBeenCalled()
    expect(idle2Remove).not.toHaveBeenCalled()
    expect(idle1Set).not.toHaveBeenCalled()
    expect(idle2Set).not.toHaveBeenCalled()
  })

  it("resolves default focus target priority [autofocus] > main > h1..h6 in a single pass", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    class AppFocusNestedAuto extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML = `<button autofocus data-auto>Auto</button>`
      }
    }
    class AppFocusPriorityAll extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML = `
          <h1>Heading</h1>
          <main><p>Main</p></main>
          <app-focus-nested-auto></app-focus-nested-auto>
        `
      }
    }
    class AppFocusMainOverHeading extends HTMLElement {
      constructor() {
        super()
        this.attachShadow({ mode: "open" }).innerHTML = `
          <h1>Heading first</h1>
          <section><main><p>Main second</p></main></section>
        `
      }
    }
    for (const [tag, ctor] of [
      ["app-focus-nested-auto", AppFocusNestedAuto],
      ["app-focus-priority-all", AppFocusPriorityAll],
      ["app-focus-main-over-heading", AppFocusMainOverHeading],
    ] as const) {
      if (!customElements.get(tag)) customElements.define(tag, ctor)
    }

    const qsaSpy = vi.spyOn(Element.prototype, "querySelectorAll")
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/all", tag: "app-focus-priority-all" },
        { path: "/main-vs-h1", tag: "app-focus-main-over-heading" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    try {
      await router.navigate("/all")
      const nested = outlet.firstElementChild?.shadowRoot?.querySelector("app-focus-nested-auto")
      expect(nested?.shadowRoot?.activeElement?.hasAttribute("data-auto")).toBe(true)

      await router.navigate("/main-vs-h1")
      expect(outlet.firstElementChild?.shadowRoot?.activeElement?.tagName.toLowerCase()).toBe(
        "main",
      )

      expect(qsaSpy.mock.calls.some(([sel]) => sel === "*")).toBe(false)
    } finally {
      qsaSpy.mockRestore()
    }
  })

  it("short-circuits route matching in renderApp, preserves dynamic-before-static precedence, and validates snapshots in one pass", async () => {
    class MemoryCache {
      dehydrate(): ReadonlyArray<readonly [string, unknown]> {
        return []
      }
      hydrate(): void {}
    }

    const untouchedPathGetter = vi.fn(() => "/never-reached")
    const freshRoutes = (): readonly NaosRoute[] => [
      { path: "/fast", tag: "app-fast", loader: () => ({ ok: true }) },
      {
        get path() {
          return untouchedPathGetter()
        },
        tag: "app-never",
      },
    ]

    const first = await renderApp({
      request: new Request("https://naos.test/fast"),
      Cache: MemoryCache,
      routes: freshRoutes,
      render: () => "<app-fast></app-fast>",
      expiresAt: Date.now() + 60_000,
    })
    expect(first.snapshot.data).toEqual({ ok: true })
    expect(untouchedPathGetter).not.toHaveBeenCalled()

    // Dynamic route declared before a static route must keep winning on cached tables.
    const staticRoutes = defineRoutes([
      { path: "/:slug", tag: "app-dynamic", loader: ({ params }) => ({ dynamic: params.slug }) },
      { path: "/about", tag: "app-static", loader: () => ({ static: true }) },
    ] as const)
    for (let i = 0; i < 3; i += 1) {
      const rendered = await renderApp({
        request: new Request("https://naos.test/about"),
        Cache: MemoryCache,
        routes: () => staticRoutes,
        render: () => "<app-dynamic></app-dynamic>",
        expiresAt: Date.now() + 60_000,
      })
      expect(rendered.snapshot.route).toBe("/:slug")
      expect(rendered.snapshot.data).toEqual({ dynamic: "about" })
    }

    // Single-pass JSON-safety validation catches non-JSON edge cases.
    const makeOpts = (actionData: unknown) => ({
      request: new Request("https://naos.test/fast"),
      Cache: MemoryCache,
      routes: () => [{ path: "/fast", tag: "app-fast" }],
      render: () => "<app-fast></app-fast>",
      expiresAt: Date.now() + 60_000,
      actionData,
    })
    const sparse: unknown[] = [1]
    sparse[2] = 3
    const withExtraProp = Object.assign([1], { extra: "bad" })
    const circular: Record<string, unknown> = {}
    circular.self = circular

    for (const invalid of [
      new Date(),
      { toJSON: () => "coerced" },
      { bad: Number.NaN },
      { bad: undefined },
      { [Symbol("k")]: 1 },
      new Map(),
      sparse,
      withExtraProp,
      circular,
    ]) {
      await expect(renderApp(makeOpts(invalid))).rejects.toThrow("non-JSON")
    }

    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 })
    const okNullProto = await renderApp(makeOpts(nullProto))
    expect(JSON.parse(okNullProto.serializedSnapshot).actionData).toEqual({ a: 1 })
  })

  it("defers scroll position sessionStorage writes until visibilitychange(hidden), pagehide, or stop()", async () => {
    const setItem = vi.fn()
    const items = new Map<string, string>()
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        setItem(key, value)
        items.set(key, value)
      },
    }
    const platform = setupPlatform("https://naos.test/a", { storage })
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")

    const router = createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/a", tag: "app-defer-a" },
        { path: "/b", tag: "app-defer-b" },
        { path: "/c", tag: "app-defer-c" },
      ] as const),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    router.start()
    await waitForRouterWork()
    platform.setScroll({ x: 0, y: 120 })
    await router.navigate("/b")
    platform.setScroll({ x: 0, y: 340 })
    await router.navigate("/c")

    // SPA navigations kept positions in memory without synchronous storage writes.
    expect(setItem).not.toHaveBeenCalled()

    // Backgrounding the tab flushes pending scroll positions once.
    const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState")
    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      })
      document.dispatchEvent(new Event("visibilitychange"))
      expect(setItem).toHaveBeenCalledTimes(1)
      const persisted = JSON.parse(items.get("naos-router:scroll-positions") ?? "[]") as Array<
        [string, { x: number; y: number }]
      >
      expect(persisted.map(([, pos]) => pos.y)).toEqual([120, 340, 0])
    } finally {
      if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility)
      else delete (document as { visibilityState?: string }).visibilityState
      router.stop()
    }
  })
})

describe("route actions wait for modules and drop prefetches (#576)", () => {
  function setupActionRouter(
    save: Pick<NaosRoute<"/save">, "action" | "load" | "loader">,
    options: { itemsLoader?: () => unknown } = {},
  ) {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const platform = setupPlatform("https://naos.test/")
    return createRouter({
      outlet,
      routes: defineRoutes([
        { path: "/items", tag: "app-576-items", loader: options.itemsLoader ?? (() => "items") },
        { path: "/save", tag: "app-576-save", ...save },
      ]),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })
  }

  const post = { formData: {}, method: "post" } as const

  it("does not start the action before every module of the chain loaded", async () => {
    document.body.innerHTML = `<main data-outlet></main>`
    const outlet = document.querySelector("[data-outlet]")
    if (!outlet) throw new Error("Missing test outlet.")
    const events: string[] = []
    let resolveLayout = () => {}
    const platform = setupPlatform("https://naos.test/")
    const router = createRouter({
      outlet,
      routes: defineRoutes([
        {
          path: "/shop",
          createElement: () => {
            const element = document.createElement("section")
            element.innerHTML = `<div data-naos-router-outlet></div>`
            return element
          },
          load: () => {
            events.push("layout:load")
            return new Promise<void>((resolve) => {
              resolveLayout = resolve
            })
          },
          children: [
            {
              path: "save",
              tag: "app-576-save",
              load: () => void events.push("leaf:load"),
              action: () => {
                events.push("action")
                return "saved"
              },
              loader: () => void events.push("loader"),
            },
          ],
        },
      ]),
      ...({ platform: platform.routerPlatform } as { platform: unknown }),
    })

    const submitting = router.submit("/shop/save", post)
    await waitForRouterWork()
    expect(events).toEqual(["layout:load", "leaf:load"])

    resolveLayout()
    expect((await submitting)?.actionData).toBe("saved")
    expect(events).toEqual(["layout:load", "leaf:load", "action", "loader"])
  })

  it("does not run the action when a route module fails to load", async () => {
    const action = vi.fn()
    const itemsLoader = vi.fn(() => "items")
    const router = setupActionRouter(
      { load: () => Promise.reject(new Error("chunk failed")), action },
      { itemsLoader },
    )
    const errors = vi.fn()
    router.addEventListener("naos:actionerror", errors)

    await router.prefetch("/items")
    await expect(router.submit("/save", post)).rejects.toThrow("chunk failed")

    expect(action).not.toHaveBeenCalled()
    expect(errors).toHaveBeenCalledTimes(1)
    // Nothing was mutated, so the prefetched data is still good.
    await router.navigate("/items")
    expect(itemsLoader).toHaveBeenCalledTimes(1)
  })

  it("does not run the action of a submission superseded while its module loads", async () => {
    const action = vi.fn()
    let resolveLoad = () => {}
    const router = setupActionRouter({
      load: () =>
        new Promise<void>((resolve) => {
          resolveLoad = resolve
        }),
      action,
    })

    const submitting = router.submit("/save", post)
    await router.navigate("/items")
    resolveLoad()

    await expect(submitting).resolves.toBeNull()
    expect(action).not.toHaveBeenCalled()
  })

  it("drops prefetched data when an action fails after it changed something", async () => {
    for (const sync of [true, false]) {
      let count = 0
      const router = setupActionRouter(
        {
          action: () => {
            count += 1
            if (sync) throw new Error("mail failed")
            return Promise.reject(new Error("mail failed"))
          },
        },
        { itemsLoader: () => count },
      )

      await router.prefetch("/items")
      await expect(router.submit("/save", post)).rejects.toThrow("mail failed")
      await router.prefetch("/items")
      expect((await router.navigate("/items"))?.data).toBe(1)
    }
  })

  it("drops prefetched data when revalidation fails after the action", async () => {
    let count = 0
    const router = setupActionRouter(
      {
        load: () => Promise.resolve(),
        action: () => {
          count += 1
        },
        loader: () => Promise.reject(new Error("revalidation failed")),
      },
      { itemsLoader: () => count },
    )

    await router.prefetch("/items")
    await expect(router.submit("/save", post)).rejects.toThrow("revalidation failed")
    expect((await router.navigate("/items"))?.data).toBe(1)
  })

  it("drops data prefetched while the action was running", async () => {
    let count = 0
    let finish = () => {}
    const router = setupActionRouter(
      {
        action: async () => {
          await new Promise<void>((resolve) => {
            finish = resolve
          })
          count += 1
        },
      },
      { itemsLoader: () => count },
    )

    const submitting = router.submit("/save", post)
    await waitForRouterWork()
    await router.prefetch("/items")
    finish()
    await submitting
    expect((await router.navigate("/items"))?.data).toBe(1)
  })

  it("does not reuse earlier prefetches for a navigation that supersedes a running action", async () => {
    let count = 0
    const router = setupActionRouter(
      {
        action: () => {
          count += 1
          return new Promise(() => {})
        },
      },
      { itemsLoader: () => count },
    )

    await router.prefetch("/items")
    void router.submit("/save", post)
    await waitForRouterWork()
    expect(count).toBe(1)
    expect((await router.navigate("/items"))?.data).toBe(1)
  })
})
