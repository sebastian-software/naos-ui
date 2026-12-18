import "kerameikos/tokens.css"
import "kerameikos/font.css"
import markSmallOnDarkUrl from "kerameikos/marks/naos/mark-small-on-dark.svg"
import markSmallUrl from "kerameikos/marks/naos/mark-small.svg"
import "./showcase.css"
import "./xray-hud.wc.tsx"
import "./relay-board.wc.tsx"

import { createRouter, defineRoutes } from "@naos-ui/router"
import { restorePagesRedirect } from "./pages-redirect.ts"
import { getRelayIssueResource } from "./relay-store.ts"
import {
  getXraySnapshot,
  measureShowcaseDom,
  setXrayOpen,
  setXrayRoute,
  subscribeXray,
} from "./xray-store.ts"

const markImg = document.querySelector<HTMLImageElement>("[data-naos-mark]")
if (markImg) markImg.src = markSmallUrl
const favicon = document.createElement("link")
favicon.rel = "icon"
favicon.type = "image/svg+xml"
favicon.href = markSmallOnDarkUrl
document.head.append(favicon)

const basePath = import.meta.env.BASE_URL || "/"
restorePagesRedirect(basePath)
const outlet = document.querySelector("[data-showcase-outlet]")
if (!outlet) {
  throw new Error("Missing [data-showcase-outlet] element.")
}

function joinBase(subpath: string): string {
  const cleanBase = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath
  const cleanSub = subpath.startsWith("/") ? subpath : `/${subpath}`
  return `${cleanBase}${cleanSub}` || "/"
}

// `router.href()` already includes the base path, and `navigate()`/`replace()`
// add it again to strings that start with "/" (#414). A URL is taken as-is.
function hrefToUrl(href: string): URL {
  return new URL(href, window.location.href)
}

const routes = defineRoutes([
  {
    path: "/",
    tag: "showcase-relay-board",
    title: "Relay — Naos UI Showcase",
  },
  {
    path: "/relay",
    tag: "showcase-relay-board",
    title: "Relay — Naos UI Showcase",
  },
  {
    path: "/relay/issues/:id",
    tag: "showcase-relay-detail",
    load: () => import("./relay-detail.wc.tsx"),
    loader: async ({ params }) => {
      const resource = getRelayIssueResource(params.id)
      const snap = resource.snapshot()
      if (snap.status === "success") return snap.data
      if (snap.status === "error") return undefined
      return new Promise((resolve) => {
        const unsub = resource.subscribe(() => {
          const next = resource.snapshot()
          if (next.status === "success") {
            unsub()
            resolve(next.data)
          } else if (next.status === "error") {
            // Unknown IDs (for example a shared link to an issue created in
            // another tab) still mount the detail view, which shows a
            // not-found message with a way back to the board.
            unsub()
            resolve(undefined)
          }
        })
      })
    },
    props: ({ params }) => ({
      issueId: params.id,
    }),
    title: ({ params }) => `${params.id} · Relay — Naos UI Showcase`,
  },
  {
    path: "/launchpad",
    tag: "showcase-launchpad-app",
    load: () => import("./launchpad-app.wc.tsx"),
    title: "Launchpad — Naos UI Showcase",
  },
  {
    path: "/pulse",
    tag: "showcase-pulse-app",
    load: () => import("./pulse-app.wc.tsx"),
    title: "Pulse — Naos UI Showcase",
  },
])

const router = createRouter({
  basePath,
  outlet,
  routes,
  notFound: {
    tag: "showcase-relay-board",
    title: "Relay — Naos UI Showcase",
  },
})

// Wire top navigation hrefs with the active Vite base path.
const homeLink = document.querySelector<HTMLAnchorElement>("[data-nav-home]")
if (homeLink) homeLink.href = joinBase("/")

const appLinks = document.querySelectorAll<HTMLAnchorElement>("[data-app-nav]")
for (const link of appLinks) {
  const app = link.dataset.appNav
  if (app === "relay") link.href = joinBase("/")
  else if (app === "launchpad") link.href = joinBase("/launchpad")
  else if (app === "pulse") link.href = joinBase("/pulse")
  else if (app === "hydration") link.href = joinBase("/hydration.html")
}

function syncActiveNav(routePath: string): void {
  const activeApp = routePath.startsWith("/launchpad")
    ? "launchpad"
    : routePath.startsWith("/pulse")
      ? "pulse"
      : "relay"

  for (const link of appLinks) {
    if (link.dataset.appNav === activeApp) {
      link.setAttribute("aria-current", "page")
    } else {
      link.removeAttribute("aria-current")
    }
  }
}

router.addEventListener("naos:routechange", (event) => {
  const detail = (
    event as CustomEvent<{
      match: { route: { path: string }; url: URL }
    }>
  ).detail
  const path = detail.match.route.path
  setXrayRoute(detail.match.url.pathname)
  syncActiveNav(path)
  window.setTimeout(measureShowcaseDom, 50)
})

outlet.addEventListener("naos-relay-open-issue", (openEvent) => {
  if (!(openEvent instanceof CustomEvent)) return
  const detail = openEvent.detail as { id?: string } | undefined
  if (detail?.id) {
    void router.navigate(hrefToUrl(router.href("/relay/issues/:id", { id: detail.id })))
  }
})

outlet.addEventListener("naos-relay-back", () => {
  void router.navigate(hrefToUrl(router.href("/")))
})

// Wire X-Ray toggle button.
const xrayBtn = document.querySelector<HTMLButtonElement>("#xray-toggle")
const xrayLabel = document.querySelector<HTMLElement>("#xray-toggle-label")
if (xrayBtn) {
  xrayBtn.addEventListener("click", () => {
    const nextOpen = !getXraySnapshot().open
    setXrayOpen(nextOpen)
    if (nextOpen) {
      measureShowcaseDom()
    }
  })

  subscribeXray((snap) => {
    xrayBtn.setAttribute("aria-pressed", String(snap.open))
    if (xrayLabel) {
      xrayLabel.textContent = snap.open ? "X-Ray: On" : "X-Ray: Off"
    }
  })
}

router.start()

// Support static deep-linking from Docs (?app=launchpad or ?app=pulse) without GitHub Pages 404s.
// Only on the showcase root, so a restored deep link keeps its own route.
const queryApp =
  router.match(window.location.href)?.route.path === "/"
    ? new URLSearchParams(window.location.search).get("app")
    : null
if (queryApp === "launchpad") {
  void router.replace(hrefToUrl(router.href("/launchpad")))
} else if (queryApp === "pulse") {
  void router.replace(hrefToUrl(router.href("/pulse")))
}
