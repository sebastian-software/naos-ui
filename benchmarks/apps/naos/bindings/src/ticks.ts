// Module state lives outside the component module (`.wc.tsx` files only keep
// imports and the component function).

let ticks = 0

/** Returns 0, 1, 2, ... on successive calls. */
export function nextTick(): number {
  return ticks++
}
