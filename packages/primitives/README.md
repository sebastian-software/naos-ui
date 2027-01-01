# `@naos-ui/primitives`

`@naos-ui/primitives` is the headless overlay infrastructure for Naos: dialog,
popover, dropdown, menu, context menu, hover card, tooltip and toast. These are
the parts that are hard to get right by hand, such as focus return, dismissal,
layering, positioning and a shared toast queue. The components are written as
`.wc.tsx` modules and compiled to native Custom Elements for distribution.

Buttons, form controls, selection lists, tabs and display elements are not part
of this package. Use native HTML, or the styled components in
[`htmlplus`](https://github.com/sebastian-software/htmlplus) (not the unrelated
npm package of that name). See
[Migrating from 1.x to 2.0](../../docs/migration-2.md#primitives-are-overlays-only)
if you used them from Naos 1.x.

**Stability: experimental.** Under active design; breaking changes to component
APIs may land in minor 1.x releases and are explicitly flagged in
`CHANGELOG.md`.

Import each element you use from its own subpath. Each module registers its
tag, so a page only ships the elements it imports:

```ts
import "@naos-ui/primitives/dialog"
import "@naos-ui/primitives/tooltip"
```

The package entry registers every element at once, which is about 56 kB
min+gzip against about 11 kB for `dialog` or `popover` alone. Use it only when a page really
needs all of them, such as a component gallery:

```ts
import "@naos-ui/primitives"
```

`pnpm check-primitives-size` keeps these numbers in budget.

## Components

| Element | Purpose | Status |
| --- | --- | --- |
| `<naos-context-menu>` | Context menu region with anchored menu positioning and item selection. | Experimental overlay MVP |
| `<naos-dialog>` | Modal dialog with backdrop, focus trap, scroll lock, dismiss behavior, and focus return. | Experimental overlay MVP |
| `<naos-dropdown>` | Button-triggered dropdown/disclosure primitive. | Experimental |
| `<naos-hover-card>` | Hover/focus preview card with positioned content and open events. | Experimental overlay MVP |
| `<naos-menu>` / `<naos-menu-item>` | Flat action menu with dismiss behavior, focus return, and item selection. | Experimental overlay MVP |
| `<naos-popover>` | Positioned popover with Escape/outside dismiss, close trigger, and focus return. | Experimental overlay MVP |
| `<naos-tooltip>` | Hover/focus tooltip with positioned content, Escape close, and open events. | Experimental overlay MVP |
| `<naos-toast>` / `<naos-toast-root>` | Toast trigger and notification root with store lifecycle, dismiss behavior, parts, and CSS custom properties. | Experimental feedback MVP |

## Contracts

The primitives expose platform-readable contracts:

* `part` names for styling hooks.
* `data-state` for open and closed, plus item states such as `data-highlighted`
  on menu items.
* Overlay hooks such as `data-naos-overlay`, `data-modal`, `data-side`,
  `data-align`, `data-anchor-hidden`, and `data-layer` where applicable.
* Motion tokens (`--naos-presence-motion-duration`,
  `--naos-presence-motion-easing`) paired with native CSS `@starting-style` and
  `transition-behavior: allow-discrete` for overlay enter/exit transitions.
* CSS custom properties with `--naos-*` names.
* Native ARIA attributes where the current `.wc.tsx` compiler surface supports them.
* Naos-prefixed `CustomEvent`s such as `naos-open-change`, `naos-select`, and
  `naos-status-change`.

Shared behavior lives in private package modules under `src/internal`.
Adapters for the public Vercel UI SDK behaviors live under
`src/internal/ui-sdk`. Overlay primitives share a package-private `overlay`
helper for state attributes, geometry variable names, Escape routing,
outside-interaction classification, and layer stack ownership, plus a `presence`
helper for spring motion token classes. They are intentionally not public
exports.

## Typed Elements

Every primitive ships a generated declaration file next to its module: the
element class with typed properties, typed `addEventListener` overloads for
its `CustomEvent` payloads, and a global `HTMLElementTagNameMap` entry. In a
TypeScript consumer, `document.createElement("naos-dialog")` and
`querySelector("naos-dialog")` return `NaosDialogElement`, assigning a
mistyped prop is a compile error, and `naos-open-change` listeners receive
`CustomEvent<{ open: boolean }>`.

## Alert dialogs

Set `alert` on `naos-dialog` for a modal confirmation. Supply a `title` and
`description` (or their existing slots), and use the `close` slot to label the
safe action, such as “Cancel”. This action receives initial focus. Put other
actions in the `actions` slot so they are not included in the description.
Escape and the close action dismiss the alert; an outside press does not.
The ordinary dialog retains its existing behavior.

## Live `open`

Once connected, `.open` of context menu, dialog, dropdown, hover card, menu,
popover and tooltip returns whether the element is open right now, also after
the user opened or dismissed it. Writing the property opens or closes the
element without firing `naos-open-change`, the way a script write to a native
control fires no `change` event. The `open` attribute supplies the initial
state. A compiled parent that binds `open={isOpen()}` writes the live state as
well, each time the bound value changes; a value that stays the same does not
undo what the user did since, so update it from `naos-open-change`. A disabled menu, context menu, tooltip or hover card ignores
`.open = true`.

## Events bubble

Every event a primitive dispatches bubbles and is composed, so it crosses
shadow roots, and the overlays share names such as `naos-open-change`. A
listener on a `<naos-dialog>` also hears the `naos-open-change` of a
`<naos-popover>` inside it. Check the target when a listener should only react to its own element:

```ts
const dialog = document.querySelector("naos-dialog")!
dialog.addEventListener("naos-open-change", (event) => {
  if (event.target !== event.currentTarget) return
  console.log("dialog open:", (event as CustomEvent<{ open: boolean }>).detail.open)
})
```

A primitive dispatches its events from its host element. An event from
inside another component's shadow root reaches the listener retargeted to that
component's host, so the check only passes for the element's own events.

## Menu choices

Menu items default to actions: activating one emits `naos-select` on the menu
with `{ value }` and closes it. Set `type="checkbox"` or `type="radio"` on a
`naos-menu-item` for a persistent choice. The item owns its reflected `checked`
attribute; applications can also set or remove it. Activating a choice keeps the
menu open and emits a bubbling, composed `naos-checked-change` from the item
with `{ value, checked }`. Radio items with the same `name` within one menu are
exclusive (unnamed radios form one group). Initially, the first checked radio in a
group wins; a newly checked, inserted, or regrouped radio wins over its peers.
Reactivating the selected radio has no effect or event.
Disabled items cannot be activated. An item without a `value` uses its `label`,
or else its text, as the value. The menu sets the `role`, `id` and ARIA state of
its items when it first opens. For example:

```html
<naos-menu label="Preferences">
  <naos-menu-item type="checkbox" value="grid" checked>Show grid</naos-menu-item>
  <naos-menu-item type="radio" name="size" value="small" checked>Small</naos-menu-item>
  <naos-menu-item type="radio" name="size" value="large">Large</naos-menu-item>
  <naos-menu-item value="reset">Reset</naos-menu-item>
</naos-menu>
```

## Toasts

There is one toaster per page. Every `naos-toast` adds to it, and every
`naos-toast-root` shows all of its toasts, so a page should have a single
`naos-toast-root`. The root shows up to four toasts at a time.
`naos-status-change` reports `visible` when a toast is shown, `queued` when
newer toasts push it out of view while it is still waiting, and `dismissing`
then `unmounted` once it is gone.

Toasts added synchronously, for example in a loop, appear together. If there are
more than four, the root shows the newest four; an older one reports `visible`
once there is room. `naos-create` fires before the toast first reports `visible`.
