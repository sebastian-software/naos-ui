export type Order = {
  readonly id: number
  readonly customer: string
  readonly city: string
  readonly status: "Open" | "Packed" | "Sent" | "Returned"
  readonly items: number
  /** In grams. */
  readonly weight: number
  /** In cents. */
  readonly total: number
  readonly date: string
}

export type OrderField = keyof Order

export type OrderSort = {
  readonly field: OrderField
  readonly direction: "ascending" | "descending"
}

const CUSTOMERS = [
  "Aster Books",
  "Birch & Sons",
  "Cobalt Studio",
  "Dune Outdoor",
  "Elm Street Bakery",
  "Fjord Supplies",
  "Granite Tools",
  "Harbor Coffee",
  "Iris Optics",
  "Juniper Garden Centre",
  "Kestrel Bikes",
] as const
const CITIES = ["Berlin", "Lisbon", "Oslo", "Porto", "Tallinn", "Utrecht", "Vienna"] as const
const STATUSES = ["Open", "Packed", "Sent", "Sent", "Sent", "Returned"] as const
const FIRST_DAY = Date.UTC(2020, 0, 1)
const DAY = 86_400_000

/** A number below `range` that looks random but is the same on every visit. */
function scatter(seed: number, range: number): number {
  let hash = Math.imul(seed + 1, 0x9e3779b1)
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b)
  return ((hash ^ (hash >>> 13)) >>> 0) % range
}

export const ORDERS: readonly Order[] = Array.from({ length: 50_000 }, (_, index) => {
  const pick = (field: number, range: number) => scatter(index * 8 + field, range)
  const items = 1 + pick(0, 24)
  return {
    id: index + 1,
    customer: CUSTOMERS[pick(1, CUSTOMERS.length)]!,
    city: CITIES[pick(2, CITIES.length)]!,
    status: STATUSES[pick(3, STATUSES.length)]!,
    items,
    weight: items * (20 + pick(4, 600)),
    total: items * (450 + pick(5, 9_000)),
    date: new Date(FIRST_DAY + Math.floor(index / 23) * DAY).toISOString().slice(0, 10),
  }
})

/** Orders with the same value keep their order number as the second criterion. */
export function sortOrders(orders: readonly Order[], sort: OrderSort): readonly Order[] {
  const { field, direction } = sort
  const sign = direction === "ascending" ? 1 : -1
  return orders.toSorted((a, b) => {
    const [left, right] = [a[field], b[field]]
    return (left < right ? -sign : left > right ? sign : 0) || a.id - b.id
  })
}

/** The first click on a column sorts it ascending, the second one descending. */
export function nextSort(sort: OrderSort, field: OrderField): OrderSort {
  const descending = sort.field === field && sort.direction === "ascending"
  return { field, direction: descending ? "descending" : "ascending" }
}

export function toggled(ids: ReadonlySet<number>, id: number): ReadonlySet<number> {
  const next = new Set(ids)
  if (!next.delete(id)) next.add(id)
  return next
}
