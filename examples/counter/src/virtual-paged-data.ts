import { paginatedResource, type NaosPageResult, type NaosPaginatedResource } from "@naos-ui/data"

export type PagedTopic = "all" | "deploy" | "security"

export type PagedFeedItem = {
  readonly id: string
  readonly seq: number
  readonly title: string
  readonly topic: Exclude<PagedTopic, "all">
}

export const EMPTY_PAGED_ITEMS: readonly PagedFeedItem[] = Object.freeze([])

const PAGE_SIZE = 30
const TOTAL_ITEMS_BY_TOPIC: Record<PagedTopic, number> = {
  all: 150,
  deploy: 90,
  security: 60,
}

const TITLES: Record<Exclude<PagedTopic, "all">, readonly string[]> = {
  deploy: [
    "Promote edge release artifact",
    "Verify zero-downtime canary",
    "Publish immutable assets to CDN",
  ],
  security: [
    "Rotate signed webhook key",
    "Audit Shadow DOM CSP policy",
    "Verify lockfile integrity digest",
  ],
}

const feedResources = new Map<PagedTopic, NaosPaginatedResource<PagedFeedItem>>()

export function getPagedFeedResource(topic: PagedTopic): NaosPaginatedResource<PagedFeedItem> {
  let resource = feedResources.get(topic)
  if (!resource) {
    resource = createPagedFeedResource(topic)
    feedResources.set(topic, resource)
  }
  return resource
}

export function createPagedFeedResource(topic: PagedTopic): NaosPaginatedResource<PagedFeedItem> {
  return paginatedResource<PagedFeedItem, readonly [string, PagedTopic], number>(
    ["virtual-paged-demo", topic] as const,
    ([, currentTopic], { cursor, signal }) =>
      new Promise<NaosPageResult<PagedFeedItem, number>>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort)
          const total = TOTAL_ITEMS_BY_TOPIC[currentTopic]
          const offset = cursor ?? 0
          const count = Math.min(PAGE_SIZE, Math.max(0, total - offset))
          const items: PagedFeedItem[] = Array.from({ length: count }, (_, idx) => {
            const seq = offset + idx + 1
            const itemTopic: Exclude<PagedTopic, "all"> =
              currentTopic === "all" ? (seq % 3 === 0 ? "security" : "deploy") : currentTopic
            const pool = TITLES[itemTopic]
            const title = pool[(seq - 1) % pool.length] ?? pool[0]!
            return {
              id: `${currentTopic}-${seq}`,
              seq,
              title: `${title} · batch ${Math.floor((seq - 1) / PAGE_SIZE) + 1}`,
              topic: itemTopic,
            }
          })
          const nextOffset = offset + count
          resolve({
            items,
            nextCursor: nextOffset < total ? nextOffset : null,
            totalCount: total,
          })
        }, 25)
        const onAbort = () => {
          clearTimeout(timer)
          reject(new DOMException("Aborted", "AbortError"))
        }
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener("abort", onAbort, { once: true })
      }),
    { dedupeBy: (item) => item.id },
  )
}
