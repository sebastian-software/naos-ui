import { useState } from "ardo/react"
import { Announce, Control } from "./shared"

interface Item {
  id: number
  label: string
}

const initial: Item[] = [
  "Apple",
  "Banana",
  "Cherry",
  "Date",
  "Elderberry",
  "Fig",
  "Grape",
  "Honeydew",
].map((label, id) => ({ id, label }))

const ROW_HEIGHT = 40

interface Change {
  name: string
  /** Rows Naos physically moves: kept rows minus the ones already in order. */
  moved: Set<number>
  moves: number
  /** Slots whose text a position-based update has to rewrite. */
  rewrittenSlots: Set<number>
  rewritten: number
}

function describe(name: string, previous: Item[], next: Item[]): Change {
  const oldIndex = new Map(previous.map((item, index) => [item.id, index]))
  const kept = next.filter((item) => oldIndex.has(item.id))
  const order = kept.map((item) => oldIndex.get(item.id)!)

  // Rows inside one longest increasing run of old positions can stay put;
  // every other kept row has to move. Patience sorting with back-pointers.
  const moved = new Set<number>()
  const tails: number[] = []
  const tailIndex: number[] = []
  const parent: number[] = []
  order.forEach((value, index) => {
    let low = 0
    let high = tails.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (tails[mid]! < value) low = mid + 1
      else high = mid
    }
    tails[low] = value
    tailIndex[low] = index
    parent[index] = low > 0 ? tailIndex[low - 1]! : -1
  })
  const inRun = new Set<number>()
  let cursor = tailIndex[tails.length - 1] ?? -1
  while (cursor >= 0) {
    inRun.add(cursor)
    cursor = parent[cursor]!
  }
  kept.forEach((item, index) => {
    if (!inRun.has(index)) moved.add(item.id)
  })

  const rewrittenSlots = new Set<number>()
  let rewritten = 0
  const length = Math.max(previous.length, next.length)
  for (let slot = 0; slot < length; slot += 1) {
    if (previous[slot]?.id !== next[slot]?.id) {
      rewritten += 1
      rewrittenSlots.add(slot)
    }
  }

  return { name, moved, moves: kept.length - tails.length, rewrittenSlots, rewritten }
}

/** Two strategies for the same list change, with state that reveals the difference. */
export function KeyedList() {
  const [items, setItems] = useState(initial)
  const [change, setChange] = useState<Change | null>(null)
  const [checkedById, setCheckedById] = useState<Set<number>>(new Set([1]))
  const [checkedBySlot, setCheckedBySlot] = useState<Set<number>>(new Set([1]))

  function apply(name: string, next: Item[]) {
    setChange(describe(name, items, next))
    setItems(next)
    // A position-based list keeps state on the slot, so a removed slot loses it.
    setCheckedBySlot((current) => new Set([...current].filter((slot) => slot < next.length)))
  }

  function swap(a: number, b: number) {
    const next = [...items]
    if (!next[a] || !next[b]) return
    ;[next[a], next[b]] = [next[b]!, next[a]!]
    apply(`Swapped rows ${a + 1} and ${b + 1}`, next)
  }

  function toggle(set: Set<number>, key: number): Set<number> {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }

  const height = initial.length * ROW_HEIGHT

  return (
    <div className="nx-lists">
      <div className="nx-controls">
        <Control onClick={() => swap(1, 6)} disabled={items.length < 7}>
          Swap 2nd and 7th
        </Control>
        <Control
          onClick={() => {
            const last = items.at(-1)
            if (last) apply("Moved the last row to the top", [last, ...items.slice(0, -1)])
          }}
        >
          Move last to top
        </Control>
        <Control
          onClick={() =>
            apply(
              "Removed the 3rd row",
              items.filter((_, index) => index !== 2),
            )
          }
          disabled={items.length < 3}
        >
          Remove 3rd
        </Control>
        <Control
          onClick={() => {
            setItems(initial)
            setChange(null)
            setCheckedById(new Set([1]))
            setCheckedBySlot(new Set([1]))
          }}
        >
          Reset
        </Control>
      </div>
      <p className="nx-lists-hint">
        Tick a box, then change the list. Watch which fruit the tick stays with.
      </p>
      <div className="nx-lists-grid">
        <section aria-label="Update by position">
          <h4>Update by position</h4>
          <p className="nx-race-sub">
            Rows stay where they are, and their text is rewritten.
            {change ? ` Rewrote ${change.rewritten} rows.` : ""}
          </p>
          <ul className="nx-list" style={{ height }}>
            {items.map((item, slot) => {
              const rewritten = change?.rewrittenSlots.has(slot) ?? false
              return (
                <li
                  key={`slot-${slot}-${item.id}`}
                  className={`nx-list-row${rewritten ? " is-rewritten" : ""}`}
                  style={{ transform: `translateY(${slot * ROW_HEIGHT}px)` }}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={checkedBySlot.has(slot)}
                      onChange={() => setCheckedBySlot(toggle(checkedBySlot, slot))}
                    />
                    {item.label}
                  </label>
                </li>
              )
            })}
          </ul>
        </section>
        <section aria-label="Update by key, the Naos way" className="is-naos">
          <h4>Update by key (Naos)</h4>
          <p className="nx-race-sub">
            Each row belongs to one fruit and moves with it.
            {change ? ` Moved ${change.moves} ${change.moves === 1 ? "row" : "rows"}.` : ""}
          </p>
          <ul className="nx-list" style={{ height }}>
            {initial
              .filter((item) => items.some((entry) => entry.id === item.id))
              .map((item) => {
                const index = items.findIndex((entry) => entry.id === item.id)
                const moved = change?.moved.has(item.id) ?? false
                return (
                  <li
                    key={`id-${item.id}`}
                    className={`nx-list-row is-keyed${moved ? " is-moved" : ""}`}
                    style={{ transform: `translateY(${index * ROW_HEIGHT}px)` }}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={checkedById.has(item.id)}
                        onChange={() => setCheckedById(toggle(checkedById, item.id))}
                      />
                      {item.label}
                    </label>
                  </li>
                )
              })}
          </ul>
        </section>
      </div>
      <Announce>
        {change
          ? `${change.name}. By position, ${change.rewritten} rows were rewritten and ticks stay on their slot. By key, Naos moved ${change.moves} rows and ticks stay with their fruit.`
          : ""}
      </Announce>
    </div>
  )
}
