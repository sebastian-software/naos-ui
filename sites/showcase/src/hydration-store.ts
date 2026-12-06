import { fetchResource, NaosResourceCache } from "@naos-ui/data"

export type ChunkId = "overview" | "metrics" | "changelog"
export type ChunkStatus = "unloaded" | "prefetched" | "loaded"

export type HydrationOverviewData = {
  readonly release: string
  readonly status: string
  readonly approvals: number
  readonly regions: string
}

export type HydrationRegionMetric = {
  readonly id: string
  readonly region: string
  readonly ttfbMs: number
  readonly hydrationMs: number
  readonly cacheHitRate: string
  readonly status: "healthy" | "warming"
}

export type HydrationChecklistItem = {
  readonly id: string
  readonly label: string
  readonly owner: string
  readonly done: boolean
}

export const INITIAL_OVERVIEW_DATA: HydrationOverviewData = {
  release: "Naos v1.2 Platform Rollout",
  status: "Ready for canary",
  approvals: 3,
  regions: "eu-central, us-east, ap-northeast",
}

const INITIAL_METRICS: readonly HydrationRegionMetric[] = [
  {
    id: "eu-central",
    region: "eu-central (Frankfurt)",
    ttfbMs: 18,
    hydrationMs: 2.1,
    cacheHitRate: "99.4%",
    status: "healthy",
  },
  {
    id: "us-east",
    region: "us-east (Virginia)",
    ttfbMs: 24,
    hydrationMs: 2.4,
    cacheHitRate: "98.9%",
    status: "healthy",
  },
  {
    id: "ap-northeast",
    region: "ap-northeast (Tokyo)",
    ttfbMs: 31,
    hydrationMs: 2.6,
    cacheHitRate: "97.6%",
    status: "warming",
  },
  {
    id: "sa-east",
    region: "sa-east (São Paulo)",
    ttfbMs: 42,
    hydrationMs: 2.9,
    cacheHitRate: "96.2%",
    status: "warming",
  },
]

let checklistItems: readonly HydrationChecklistItem[] = [
  {
    id: "dsd-markup",
    label: "Prerender Declarative Shadow DOM with inline styles",
    owner: "Compiler",
    done: true,
  },
  {
    id: "snapshot-cache",
    label: "Dehydrate NaosResourceCache into #naos-snapshot",
    owner: "Data & Router",
    done: true,
  },
  {
    id: "inplace-upgrade",
    label: "Upgrade existing DOM host in-place without remounting",
    owner: "Runtime",
    done: true,
  },
  {
    id: "lazy-chunks",
    label: "Load secondary routes on demand via import() code splitting",
    owner: "Router",
    done: false,
  },
]

export const hydrationCache = new NaosResourceCache()

let loaderFetchCount = 0
let overviewServerData: HydrationOverviewData = INITIAL_OVERVIEW_DATA

export function getLoaderFetchCount(): number {
  return loaderFetchCount
}

export function incrementLoaderFetchCount(): number {
  loaderFetchCount += 1
  return loaderFetchCount
}

export const hydrationOverviewResource = fetchResource<HydrationOverviewData, string>(
  "hydration-overview",
  async () => {
    incrementLoaderFetchCount()
    await new Promise((resolve) => window.setTimeout(resolve, 40))
    return overviewServerData
  },
  { cache: hydrationCache },
)

export const hydrationMetricsResource = fetchResource<readonly HydrationRegionMetric[], string>(
  "hydration-metrics",
  async () => {
    incrementLoaderFetchCount()
    await new Promise((resolve) => window.setTimeout(resolve, 60))
    return INITIAL_METRICS
  },
  { cache: hydrationCache },
)

export const hydrationChecklistResource = fetchResource<readonly HydrationChecklistItem[], string>(
  "hydration-checklist",
  async () => {
    incrementLoaderFetchCount()
    await new Promise((resolve) => window.setTimeout(resolve, 50))
    return checklistItems
  },
  { cache: hydrationCache },
)

export function approveHydrationRelease(): void {
  const snap = hydrationOverviewResource.snapshot()
  const current = snap.status === "success" ? snap.data : overviewServerData
  const next: HydrationOverviewData = {
    ...current,
    approvals: current.approvals + 1,
    status: current.approvals + 1 >= 4 ? "Approved for production" : current.status,
  }
  overviewServerData = next
  void hydrationOverviewResource.mutate?.(next, { revalidate: false })
}

export function toggleHydrationChecklistItem(id: string): void {
  const snap = hydrationChecklistResource.snapshot()
  const current = snap.status === "success" ? snap.data : checklistItems
  const next = current.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
  checklistItems = next
  void hydrationChecklistResource.mutate?.(next, { revalidate: false })
}

export function filterRegionMetrics(
  items: readonly HydrationRegionMetric[],
  filter: "all" | "healthy" | "warming",
): readonly HydrationRegionMetric[] {
  if (filter === "all") return items
  return items.filter((item) => item.status === filter)
}

export function countDoneChecklist(items: readonly HydrationChecklistItem[]): number {
  let done = 0
  for (const item of items) {
    if (item.done) done += 1
  }
  return done
}

export const EMPTY_METRICS: readonly HydrationRegionMetric[] = []
export const EMPTY_CHECKLIST: readonly HydrationChecklistItem[] = []
