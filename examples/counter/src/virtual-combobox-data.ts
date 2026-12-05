import { paginatedResource, type NaosPageResult, type NaosPaginatedResource } from "@naos-ui/data"

export type AsyncCityItem = {
  readonly value: string
  readonly label: string
  readonly description: string
  readonly region: string
}

export const EMPTY_CITY_ITEMS: readonly AsyncCityItem[] = Object.freeze([])

const REGIONS = ["Europe", "North America", "Asia-Pacific", "South America"] as const
const PREFIXES = ["Neo", "Port", "San", "Bad", "Alten", "Nord", "Vila", "Kobe"] as const
const ROOTS = ["haven", "berg", "ford", "stadt", "bay", "ridge", "bridge", "vale"] as const

const ALL_CITIES: readonly AsyncCityItem[] = Array.from({ length: 240 }, (_, idx) => {
  const prefix = PREFIXES[idx % PREFIXES.length]!
  const root = ROOTS[Math.floor(idx / PREFIXES.length) % ROOTS.length]!
  const region = REGIONS[idx % REGIONS.length]!
  const code = String(idx + 1).padStart(3, "0")
  return {
    value: `city-${code}`,
    label: `${prefix}${root} #${code}`,
    description: `${region} · UTC${idx % 2 === 0 ? "+" : "-"}${(idx % 9) + 1}`,
    region,
  }
})

const PAGE_SIZE = 25
const cache = new Map<string, NaosPaginatedResource<AsyncCityItem>>()

export function getAsyncCityResource(query: string): NaosPaginatedResource<AsyncCityItem> {
  const normalized = query.trim().toLocaleLowerCase()
  let resource = cache.get(normalized)
  if (!resource) {
    resource = paginatedResource<AsyncCityItem, readonly [string, string], number>(
      ["async-city-search", normalized] as const,
      ([, q], { cursor, signal }) =>
        new Promise<NaosPageResult<AsyncCityItem, number>>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener("abort", onAbort)
            const matched =
              q === ""
                ? ALL_CITIES
                : ALL_CITIES.filter(
                    (c) =>
                      c.label.toLocaleLowerCase().includes(q) ||
                      c.region.toLocaleLowerCase().includes(q),
                  )
            const offset = cursor ?? 0
            const slice = matched.slice(offset, offset + PAGE_SIZE)
            const nextOffset = offset + slice.length
            resolve({
              items: slice,
              nextCursor: nextOffset < matched.length ? nextOffset : null,
              totalCount: matched.length,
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
      { dedupeBy: (item) => item.value },
    )
    cache.set(normalized, resource)
  }
  return resource
}

export function renderHighlightedCity(query: string): (item: AsyncCityItem) => Node {
  const needle = query.trim().toLocaleLowerCase()
  return (item) => {
    const wrap = document.createElement("span")
    wrap.dataset.cityRow = item.value
    wrap.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:0.5rem;width:100%;font-size:0.84rem;"

    const labelSpan = document.createElement("span")
    const matchIndex = needle ? item.label.toLocaleLowerCase().indexOf(needle) : -1
    if (matchIndex >= 0) {
      const before = item.label.slice(0, matchIndex)
      const hit = item.label.slice(matchIndex, matchIndex + needle.length)
      const after = item.label.slice(matchIndex + needle.length)
      const mark = document.createElement("mark")
      mark.style.cssText = "background:#fef08a;color:#18202a;border-radius:2px;padding:0 1px;"
      mark.textContent = hit
      labelSpan.append(before, mark, after)
    } else {
      labelSpan.textContent = item.label
    }

    const regionSpan = document.createElement("span")
    regionSpan.textContent = item.region
    regionSpan.style.cssText = "font-size:0.72rem;color:#475569;flex:none;"

    wrap.append(labelSpan, regionSpan)
    return wrap
  }
}
