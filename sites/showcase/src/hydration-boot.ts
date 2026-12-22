import "kerameikos/tokens.css"
import "kerameikos/font.css"
import markSmallUrl from "kerameikos/marks/naos/mark-small.svg"
import { restorePagesRedirect } from "./pages-redirect.ts"

// Zero-Naos-dependency boot harness for hydration.html.
// At T=0ms, zero @naos-ui/* modules (router, runtime, or route components) have
// been loaded. The user can inspect the native browser-parsed Declarative Shadow
// DOM before clicking "Boot router & hydrate" to trigger dynamic import().

// A deep link such as /showcase/hydration/metrics arrives here through the
// Pages 404 fallback. Restore it and boot right away so that route renders.
// The hydration router has no not-found route, so an unknown sub-path falls
// back to this page's own URL without booting.
const hydrationBase = import.meta.env.BASE_URL || "/"
const hydrationSubRoutes = ["hydration/metrics", "hydration/checklist"].map(
  (route) => `${hydrationBase}${route}`,
)

// GitHub Pages and the Vite servers also serve this page at /hydration, without
// the extension. The router only knows /hydration.html, so switch the address
// to that before it boots; otherwise no route matches and hydration stalls.
function canonicalizeExtensionlessUrl(): void {
  const { pathname, search, hash } = window.location
  if (pathname !== `${hydrationBase}hydration`) return
  window.history.replaceState(
    window.history.state,
    "",
    `${hydrationBase}hydration.html${search}${hash}`,
  )
}

canonicalizeExtensionlessUrl()

function restoreHydrationDeepLink(): boolean {
  if (!restorePagesRedirect(hydrationBase)) return false
  const pathname = window.location.pathname.replace(/\/+$/u, "")
  if (hydrationSubRoutes.includes(pathname)) return true
  window.history.replaceState(window.history.state, "", `${hydrationBase}hydration.html`)
  return false
}

const restoredDeepLink = restoreHydrationDeepLink()

const markImg = document.querySelector<HTMLImageElement>("[data-naos-mark]")
if (markImg) markImg.src = markSmallUrl

type ChunkId = "overview" | "metrics" | "changelog"
type ChunkStatus = "unloaded" | "prefetched" | "loaded"

const bootStart = performance.now()
const timeline = document.querySelector<HTMLUListElement>("[data-hydration-timeline]")
const bootBtn = document.querySelector<HTMLButtonElement>("[data-boot-router-btn]")
const rawToggleBtn = document.querySelector<HTMLButtonElement>("[data-raw-dsd-toggle]")
const rawDrawer = document.querySelector<HTMLElement>("[data-raw-dsd-drawer]")
const proofBanner = document.querySelector<HTMLElement>("[data-hydration-proof]")

const metricElStatus = document.querySelector<HTMLElement>("[data-metric-el-status]")
const metricShadow = document.querySelector<HTMLElement>("[data-metric-shadow]")
const metricChunks = document.querySelector<HTMLElement>("[data-metric-chunks]")
const metricFetches = document.querySelector<HTMLElement>("[data-metric-fetches]")

const chunkStatus: Record<ChunkId, ChunkStatus> = {
  overview: "unloaded",
  metrics: "unloaded",
  changelog: "unloaded",
}

function appendTimeline(message: string): void {
  if (!timeline) return
  const elapsed = Math.round(performance.now() - bootStart)
  const item = document.createElement("li")
  const time = document.createElement("span")
  time.className = "hyd-timeline-time"
  time.textContent = `+${elapsed}ms`
  const text = document.createElement("span")
  text.textContent = message
  item.append(time, text)
  timeline.append(item)
  timeline.scrollTop = timeline.scrollHeight
}

function renderChunkCounters(): void {
  let loadedCount = 0
  for (const id of ["overview", "metrics", "changelog"] as const) {
    const state = chunkStatus[id]
    if (state === "loaded" || state === "prefetched") {
      loadedCount += 1
    }
    const pill = document.querySelector<HTMLElement>(`[data-chunk-pill="${id}"]`)
    if (pill) {
      pill.dataset.state = state
      pill.textContent =
        state === "loaded" ? "loaded" : state === "prefetched" ? "prefetched" : "unloaded"
    }
  }
  if (metricChunks) {
    metricChunks.textContent = `${loadedCount} / 3`
    metricChunks.dataset.tone = loadedCount > 0 ? "ok" : "warn"
  }
}

function inspectInitialDsd(): void {
  const hostEl = document.querySelector("[data-hydration-outlet] showcase-hydration-overview")
  const isDefined = customElements.get("showcase-hydration-overview") !== undefined
  const hasShadow = Boolean(hostEl?.shadowRoot)

  if (metricElStatus) {
    metricElStatus.textContent = isDefined ? ":defined" : ":not(:defined)"
    metricElStatus.dataset.tone = isDefined ? "ok" : "warn"
  }
  if (metricShadow) {
    metricShadow.textContent = hasShadow ? "Active (DSD)" : "None"
    metricShadow.dataset.tone = hasShadow ? "ok" : "warn"
  }
  renderChunkCounters()

  appendTimeline(
    hasShadow
      ? 'Browser parsed <template shadowrootmode="open"> natively (0 kB Naos JS)'
      : "Initial HTML loaded",
  )
}

let booted = false

async function bootNow(): Promise<void> {
  if (booted) return
  booted = true
  if (bootBtn) {
    bootBtn.disabled = true
    bootBtn.textContent = "Booting router..."
  }

  const { bootHydrationRouter } = await import("./hydration-main.ts")
  bootHydrationRouter({
    onChunkStatus(id, state) {
      chunkStatus[id] = state
      renderChunkCounters()
    },
    onEvent(message) {
      appendTimeline(message)
    },
    onFetchCount(count) {
      if (metricFetches) {
        metricFetches.textContent = String(count)
        metricFetches.dataset.tone = "ok"
      }
    },
    onRouteActive(id) {
      // onHydrated only runs for Overview; a direct load of another route ends here.
      if (bootBtn && bootBtn.textContent === "Booting router...") {
        bootBtn.textContent = "Router booted"
      }
      const links = document.querySelectorAll<HTMLAnchorElement>("[data-hydration-route]")
      for (const link of links) {
        if (link.dataset.hydrationRoute === id) {
          link.setAttribute("aria-current", "page")
        } else {
          link.removeAttribute("aria-current")
        }
      }
    },
    onHydrated({ hostPreserved, shadowPreserved, snapshotUsed, snapshotMismatch }) {
      if (metricElStatus) {
        metricElStatus.textContent = ":defined"
        metricElStatus.dataset.tone = "ok"
      }
      if (bootBtn) {
        // A direct load of another route replaces the DSD host before Overview commits.
        bootBtn.textContent =
          hostPreserved && shadowPreserved ? "Hydrated in-place" : "Router booted"
      }
      if (proofBanner) {
        proofBanner.hidden = false
        proofBanner.dataset.hostPreserved = String(hostPreserved)
        proofBanner.dataset.shadowPreserved = String(shadowPreserved)
        proofBanner.dataset.snapshotUsed = String(snapshotUsed)
        proofBanner.dataset.snapshotMismatch = snapshotMismatch ?? "none"
        proofBanner.textContent =
          hostPreserved && shadowPreserved
            ? `In-place upgrade verified: exact same DOM host & ShadowRoot reused (${snapshotUsed ? "snapshot cache hydrated, 0 loader fetches" : "client loader"}). Now hover or click Metrics / Checklist to load chunks 2 & 3 on demand.`
            : snapshotMismatch
              ? `Snapshot rejected (${snapshotMismatch}) — replaced prerendered shell and ran client loader. Now hover or click Metrics / Checklist to load chunks 2 & 3 on demand.`
              : "Router hydrated active route. Now hover or click Metrics / Checklist to load chunks 2 & 3 on demand."
      }
    },
  })
}

inspectInitialDsd()

bootBtn?.addEventListener("click", () => {
  void bootNow()
})

rawToggleBtn?.addEventListener("click", () => {
  if (!rawDrawer || !rawToggleBtn) return
  const nextHidden = !rawDrawer.hidden
  rawDrawer.hidden = nextHidden
  rawToggleBtn.setAttribute("aria-expanded", String(!nextHidden))
  rawToggleBtn.textContent = nextHidden ? "Inspect DSD HTML" : "Hide DSD HTML"
})

if (restoredDeepLink || new URLSearchParams(window.location.search).has("autoBoot")) {
  void bootNow()
}
