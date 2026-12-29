# ADR 0027: Control-Flow Retention And Component Boundaries

Status: Accepted

Weight: P1

## Context

Round 2 performance work (Epic #242) examined three remaining gaps between
compiled Naos components and hand-written vanilla DOM:

1. **`<Show>` toggle semantics (#240):** `<Show>` compiles to a `display: none`
   visibility toggle with inactive-branch binding guards rather than detaching
   and reconstructing its subtree. Unmounting `<Show>` branches would reduce
   retained DOM in rarely opened panels, but changes Custom Element lifecycle
   timing, breaks zero-allocation toggles, and complicates Declarative Shadow
   DOM hydration.
2. **Filtered keyed lists (#227):** Switching filters on a keyed `<For>` list
   (such as TodoMVC's All / Active / Completed views) destroys filtered-out rows
   and rebuilds their DOM and child Custom Elements when toggled back, whereas
   vanilla implementations keep rows around across filter switches. Retaining
   all removed rows unconditionally would leak memory in long-lived lists with
   unbounded key churn.
3. **Leaf child Custom Elements (#228):** Mounting a leaf child Custom Element
   per list row incurs Custom Element upgrade and Shadow Root setup compared to
   a single flat DOM tree. Auto-inlining leaf child components into their parent
   at compile time would remove that boundary cost, but changes the observable
   DOM and CSS contract.

Naos needs durable, 2.x-compatible decisions for all three.

## Decision

1. **Keep `<Show>` keep-mounted in 2.x (#240):**
   - `<Show>` continues to keep its rendered branch mounted and toggle
     visibility with `display: none` while guarding inactive branch bindings so
     they neither evaluate nor write while hidden.
   - This preserves zero-allocation toggles, deterministic Declarative Shadow
     DOM hydration, and non-breaking 2.x lifecycle behavior.
   - Authors who need genuine unmount/remount lifecycle (disconnecting child
     Custom Elements, running `onDisconnected` / effect cleanups, or reclaiming
     DOM for heavy panels) use a 0-or-1-item keyed `<For>` instead, documented
     in `docs/authoring.md`.

2. **Add opt-in bounded row retention on `<For>` (`keepAlive`) (#227):**
   - `<For>` accepts a static compile-time `keepAlive?: boolean | number`
     attribute (`keepAlive` or `keepAlive={true}` for the default cap of `1000`
     retained rows, `keepAlive={false}` to disable, or a positive integer
     literal cap).
   - Non-literal values, non-positive or non-integer numbers, and combining
     `keepAlive` with `virtual` are rejected at compile time with
     `NAOS_UNSUPPORTED_LIST_RENDERER`.
   - Lists without `keepAlive` (or with `keepAlive={false}`) emit the unchanged
     `reconcileKeyedList` path and pay zero extra runtime or bundle cost.
   - When enabled, detached non-duplicate rows are parked in a per-list bounded
     `Map` (releasing callback refs while parked, preserving DOM and
     non-delegated listeners for reuse). Re-entering keys reuse their exact DOM
     node and run a full patch so external state and keyed-selector changes made
     while detached stay synchronized.
   - Eviction is FIFO/LRU after each reconciliation pass (so swapping subsets at
     the cap reuses entering rows before evicting leaving ones), and the entire
     pool is cleared and disposed when the host disconnects so pooled rows
     cannot leak memory.

3. **Do not auto-inline child components across Custom Element boundaries (#228):**
   - Every PascalCase child component compiles to its own Custom Element tag and
     Shadow DOM boundary as required by ADR 0001 and ADR 0022.
   - Auto-inlining leaf child components is explicitly rejected: erasing the
     host element breaks Shadow DOM style encapsulation, `instanceof` checks,
     element-tag selectors in CSS/tests/DevTools, `::part()` / slot contracts,
     and independent package boundaries.
   - Cross-component update performance is addressed instead at the kernel
     boundary via direct-to-kernel child prop writes and coalesced child flushes
     (#532, #534), preserving full Custom Element semantics.

## Alternatives

* **Switch `<Show>` to unmount/remount by default or add `<Show unmount>` now:**
  Changing the default would break 2.x lifecycle and DSD hydration expectations.
  Adding a second `<Show>` mode overlaps with keyed `<For>` while adding
  conditional-hydration complexity that is not justified in 2.x.
* **Retain removed `<For>` rows by default without opt-in or without a cap:**
  Unbounded retention leaks memory in feeds, chats, and search results with
  ever-changing keys, and changes disconnect expectations for lists that rely on
  immediate row teardown.
* **Compile-time inlining of same-package leaf components behind a flag:**
  Creates two incompatible styling, DOM, and testing semantics for the same
  authored JSX depending on whether a child happens to qualify as a leaf,
  violating ADR 0001's platform-native Web Component contract.

## Consequences

* `<Show>` remains fast and predictable across 2.x with clear authoring guidance
  for unmount/remount cases.
* Filter-heavy lists (such as TodoMVC and tabbed/filtered tables) can opt into
  `<For keepAlive>` for zero-rebuild filter switches with bounded memory and
  automatic disconnect cleanup, while ordinary `<For>` lists pay zero overhead.
* Custom Element boundaries stay explicit and trustworthy: every component
  import corresponds to a real Custom Element in the DOM, DevTools, CSS, and
  tests.

## Related Milestones

Epic #242; Issues #227, #228, #233, #240; ADR 0001; ADR 0010; ADR 0013; ADR 0022
