import { createRouter, defineRoutes } from "@naos-ui/router"
import {
  getLoaderFetchCount,
  hydrationCache,
  hydrationChecklistResource,
  hydrationMetricsResource,
  hydrationOverviewResource,
  type ChunkId,
  type ChunkStatus,
} from "./hydration-store.ts"

export type HydrationCallbacks = {
  onChunkStatus(id: ChunkId, status: ChunkStatus): void
  onEvent(message: string): void
  onRouteActive(id: ChunkId, pathname: string): void
  onFetchCount(count: number): void
  onHydrated(proof: {
    readonly hostPreserved: boolean
    readonly shadowPreserved: boolean
    readonly snapshotUsed: boolean
  }): void
}

function resolveResource<Data>(resource: {
  snapshot(): { status: string; data?: Data; error?: unknown; stale?: boolean }
  subscribe(cb: () => void): () => void
}): Promise<Data> {
  return new Promise((resolve, reject) => {
    let unsub = () => {}
    const settle = (): boolean => {
      const snap = resource.snapshot()
      if (snap.status === "success" && !snap.stale) {
        unsub()
        resolve(snap.data as Data)
        return true
      }
      if (snap.status === "error") {
        unsub()
        reject(snap.error instanceof Error ? snap.error : new Error(String(snap.error)))
        return true
      }
      return false
    }
    if (settle()) return
    unsub = resource.subscribe(() => {
      settle()
    })
    settle()
  })
}

export function bootHydrationRouter(callbacks: HydrationCallbacks): void {
  const outlet = document.querySelector("[data-hydration-outlet]")
  if (!outlet) {
    throw new Error("Missing [data-hydration-outlet]")
  }

  const hostBefore = outlet.firstElementChild
  const shadowBefore = hostBefore?.shadowRoot ?? null
  const basePath = import.meta.env.BASE_URL || "/"

  const chunkStates: Record<ChunkId, ChunkStatus> = {
    overview: "unloaded",
    metrics: "unloaded",
    changelog: "unloaded",
  }

  const markChunk = (id: ChunkId, next: ChunkStatus, reason: string) => {
    if (chunkStates[id] === "loaded") return
    if (chunkStates[id] === next) return
    chunkStates[id] = next
    callbacks.onChunkStatus(id, next)
    callbacks.onEvent(reason)
  }

  // Stamp the static DSD snapshot with the live document URL and fresh expiry so
  // #takeSnapshot() validates the real route, DSD host element, and resource cache
  // identically across dev, preview, and GitHub Pages.
  const rawSnapshotText = document.querySelector<HTMLScriptElement>("#naos-snapshot")?.textContent
  let snapshotPayload: Record<string, unknown> | undefined
  if (rawSnapshotText) {
    try {
      const parsed = JSON.parse(rawSnapshotText) as Record<string, unknown>
      snapshotPayload = {
        ...parsed,
        url: window.location.href,
        expiresAt: Date.now() + 60_000,
      }
    } catch {
      snapshotPayload = undefined
    }
  }

  let snapshotMismatch: string | null = null
  const routes = defineRoutes([
    {
      path: "/hydration.html",
      tag: "showcase-hydration-overview",
      load: async () => {
        await import("./hydration-overview.wc.tsx")
        markChunk("overview", "loaded", "Loaded lazy chunk: hydration-overview.wc")
      },
      loader: async () => {
        const data = await resolveResource(hydrationOverviewResource)
        callbacks.onFetchCount(getLoaderFetchCount())
        return data
      },
      title: "Hydration & Code Splitting — Naos UI Showcase",
    },
    {
      path: "/hydration/metrics",
      tag: "showcase-hydration-metrics",
      load: async (navigation) => {
        await import("./hydration-metrics.wc.tsx")
        // The router's first navigation is also a "load"; only prefetches have a `from`.
        const isPrefetch = navigation.type === "load" && navigation.from !== null
        markChunk(
          "metrics",
          isPrefetch ? "prefetched" : "loaded",
          isPrefetch
            ? "Hover-prefetched lazy chunk: hydration-metrics.wc"
            : "Loaded lazy chunk: hydration-metrics.wc",
        )
      },
      loader: async () => {
        const data = await resolveResource(hydrationMetricsResource)
        callbacks.onFetchCount(getLoaderFetchCount())
        return data
      },
      title: "Edge Metrics · Hydration — Naos UI Showcase",
    },
    {
      path: "/hydration/checklist",
      tag: "showcase-hydration-changelog",
      load: async (navigation) => {
        await import("./hydration-changelog.wc.tsx")
        // The router's first navigation is also a "load"; only prefetches have a `from`.
        const isPrefetch = navigation.type === "load" && navigation.from !== null
        markChunk(
          "changelog",
          isPrefetch ? "prefetched" : "loaded",
          isPrefetch
            ? "Hover-prefetched lazy chunk: hydration-changelog.wc"
            : "Loaded lazy chunk: hydration-changelog.wc",
        )
      },
      loader: async () => {
        const data = await resolveResource(hydrationChecklistResource)
        callbacks.onFetchCount(getLoaderFetchCount())
        return data
      },
      title: "Rollout Checklist · Hydration — Naos UI Showcase",
    },
  ])

  const router = createRouter({
    basePath,
    outlet,
    routes,
    snapshot: snapshotPayload,
    snapshotCache: hydrationCache,
    onSnapshotMismatch(reason) {
      snapshotMismatch = reason
      callbacks.onEvent(`Snapshot mismatch (${reason}) — fell back to client loader`)
    },
  })

  // Update route links with exact base-prefixed hrefs and unlock navigation.
  const routeLinks = document.querySelectorAll<HTMLAnchorElement>("[data-hydration-route]")
  for (const link of routeLinks) {
    const id = link.dataset.hydrationRoute as ChunkId | undefined
    if (id === "overview") link.href = router.href("/hydration.html")
    else if (id === "metrics") link.href = router.href("/hydration/metrics")
    else if (id === "changelog") link.href = router.href("/hydration/checklist")
    link.removeAttribute("data-locked")
  }

  let initialCommitHandled = false

  router.addEventListener("naos:routechange", (event) => {
    const detail = (
      event as CustomEvent<{
        match: { route: { path: string }; url: URL }
      }>
    ).detail
    const path = detail.match.route.path
    const activeId: ChunkId =
      path === "/hydration/metrics"
        ? "metrics"
        : path === "/hydration/checklist"
          ? "changelog"
          : "overview"

    markChunk(activeId, "loaded", `Committed route ${path}`)
    callbacks.onRouteActive(activeId, detail.match.url.pathname)
    callbacks.onFetchCount(getLoaderFetchCount())

    if (!initialCommitHandled && activeId === "overview") {
      initialCommitHandled = true
      const hostAfter = outlet.firstElementChild
      const shadowAfter = hostAfter?.shadowRoot ?? null
      const hostPreserved = hostBefore !== null && hostBefore === hostAfter
      const shadowPreserved = shadowBefore !== null && shadowBefore === shadowAfter
      const snapshotUsed = snapshotPayload !== undefined && snapshotMismatch === null

      callbacks.onEvent(
        snapshotUsed
          ? "Hydrated NaosResourceCache from #naos-snapshot (0 loader fetches)"
          : "Booted route without snapshot",
      )
      callbacks.onHydrated({ hostPreserved, shadowPreserved, snapshotUsed })
    }
  })

  callbacks.onEvent("Loaded router shell chunk — starting hydration")
  router.start()
}
