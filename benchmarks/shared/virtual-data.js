// Shared deterministic dataset for the virtual-list benchmark (10k / 100k / 1M rows).
// Expected labels are computable in O(1) by index so the windowed verifier
// never allocates a 1M-entry mirror array.

export const VIRTUAL_WORDS = [
  "alpha",
  "bravo",
  "charlie",
  "delta",
  "echo",
  "foxtrot",
  "golf",
  "hotel",
  "india",
  "juliet",
  "kilo",
  "lima",
  "mike",
  "november",
  "oscar",
  "papa",
]

export function expectedVirtualLabel(id, updates = 0) {
  const base = `Row ${id} · ${VIRTUAL_WORDS[(id - 1) % VIRTUAL_WORDS.length]}`
  return updates > 0 ? `${base}${" !!!".repeat(updates)}` : base
}

export function buildVirtualRows(count) {
  const rows = []
  for (let i = 0; i < count; i += 1) {
    const id = i + 1
    rows.push({ id, label: `Row ${id} · ${VIRTUAL_WORDS[i % VIRTUAL_WORDS.length]}` })
  }
  return rows
}
