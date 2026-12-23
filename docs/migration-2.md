# Migrating From 1.x to 2.0

Naos 2.0 has two breaking changes:

* Props no longer reflect to HTML attributes unless you ask for it.
* `@naos-ui/primitives` only ships overlays. Its buttons, form controls,
  lists, tabs and display elements are gone.

This page shows what to change, and lists the update behavior to check if your
code observes generated DOM.

## Upgrade the Packages

All `@naos-ui/*` packages share one version. Move them to `^2.0.0` together and
rebuild every component, including those in your own component libraries.

## Attribute Reflection Is Opt-In

In 1.x, writing a `string`, `number` or `boolean` prop from JavaScript, or
passing a new value from a parent component, also wrote the matching attribute
on the element. In 2.0, `options.reflect` controls this and defaults to
`false`.

| | 1.x | 2.0 default | 2.0 with the prop in `reflect` |
| --- | --- | --- | --- |
| `<my-panel open>` in HTML sets the `open` prop | yes | yes | yes |
| `panel.setAttribute("open", "")` sets the prop | yes | yes | yes |
| `panel.open = true` adds the `open` attribute | yes | **no** | yes |
| `<Panel open={isOpen()} />` in a parent updates the attribute | yes | **no** | yes |

Inbound attributes work as before for every primitive prop, so markup and
server-rendered HTML need no change. Rich props (arrays, objects, functions)
were never attributes and can't be reflected.

### Find the Props to Reflect

A prop needs reflection when something outside the component reads its
attribute:

* the component's own CSS, such as `:host([active])`;
* page CSS, such as `my-panel[open]`;
* DOM queries, such as `querySelector("my-item[selected]")`;
* `getAttribute()`, `hasAttribute()` or a `MutationObserver` on the host.

These selectors fail silently: they still match an attribute written in HTML,
but no longer follow the property. Search your styles for `:host([` and for
attribute selectors on your own tags.

### List Them in `options.reflect`

```tsx
import type { ComponentOptions } from "@naos-ui/core"

export const options = {
  reflect: ["open"],
  styles: [":host([open]) { display: block; }"],
} satisfies ComponentOptions

export type PanelProps = {
  label?: string
  open?: boolean
}

export function Panel({ label = "Details", open = false }: PanelProps = {}) {
  return (
    <section aria-label={label} hidden={!open}>
      <slot />
    </section>
  )
}
```

`reflect: true` reflects every primitive prop and restores the 1.x behavior.
Use it to upgrade a component first and narrow the list later. The list has to be
static; an unknown or rich prop name fails with
[`NAOS_INVALID_REFLECT_PROP`](compiler-diagnostics.md).

If only the component's own CSS needs the state, you can skip reflection: put a
`data-*` attribute on an element inside the template and style that.

### Primitives

The `@naos-ui/primitives` elements opt in for the attributes they depend on.
Menus, context menus, tooltips and hover cards reflect `disabled`, the two
menus also reflect `label`, and `naos-menu-item` reflects the props its menu
reads, such as `checked` and `value`.

Other props, such as `label` on `naos-dialog`, no longer appear as attributes
when you set them from JavaScript. `custom-elements.json` in the package marks
every reflected prop with `"reflects": true`. Style an element's state through
its parts and their `data-state`, not through a host attribute that isn't
listed there.

## Primitives Are Overlays Only

In 2.0, `@naos-ui/primitives` is headless infrastructure for the parts that are
hard to write by hand. It keeps eight families:

| Family | Elements |
| --- | --- |
| Dialog | `naos-dialog` |
| Popover | `naos-popover` |
| Dropdown | `naos-dropdown` |
| Menu | `naos-menu`, `naos-menu-item` |
| Context menu | `naos-context-menu`, `naos-menu-item` |
| Hover card | `naos-hover-card` |
| Tooltip | `naos-tooltip` |
| Toast | `naos-toast`, `naos-toast-root` |

The other 25 families are removed, with their subpath exports, types and
manifest entries. Component work on them continues in
[`htmlplus`](https://github.com/sebastian-software/htmlplus), a styled
component library. It isn't a drop-in replacement: tag names, props and events
differ, and not every family below has a counterpart there yet. It isn't
published to npm so far, and the `htmlplus` package on npm is an unrelated
project, so follow the install steps in its README. Where HTML has a native element, that is often
the shortest path.

| Removed from `@naos-ui/primitives` | Native HTML to consider |
| --- | --- |
| `button`, `button-group` | `<button>`, a `role="group"` container |
| `toggle`, `toggle-group` | `<button aria-pressed>`, a group of checkboxes |
| `checkbox`, `switch` | `<input type="checkbox">`, with `role="switch"` for a switch |
| `radio-group` (with `radio`), `segmented-control` | `<input type="radio">` in a `<fieldset>` |
| `field` | `<label>` and `aria-describedby` |
| `select`, `listbox` | `<select>`, with `multiple` for a list |
| `combobox` | `<input list>` with `<datalist>` |
| `number-input`, `slider`, `rating-group` | `<input type="number">`, `<input type="range">`, radio buttons |
| `date-picker`, `file-upload` | `<input type="date">`, `<input type="file">` |
| `pin-input`, `tags-input`, `editable` | `<input>` |
| `accordion`, `collapsible` | `<details>`, with a shared `name` for an accordion |
| `tabs` (with `tab` and `tab-panel`) | None |
| `progress`, `avatar` | `<progress>`, `<img>` |

What to do:

1. Search your imports for `@naos-ui/primitives/` and your markup for `naos-`
   tags from the table. A removed subpath fails when your bundler resolves it.
   A removed tag stays in the page as an unknown element and does nothing, so
   the markup search matters.
2. Replace each one with native HTML or an `htmlplus` component.
3. Building your own control? [`formControl()`](authoring.md#form-controls)
   still compiles a component into a form-associated Custom Element.
4. If you used the `virtual` mode of `select`, `listbox` or `combobox`, render
   the rows with [`<For virtual>`](https://naos-ui.dev/guide/virtualization/).

If you can't move yet, stay on `@naos-ui/primitives` 1.x together with the rest
of the 1.x packages; the versions aren't meant to be mixed.

## Children Render After Their Parent's Effects

Scheduled updates now run in tree order: a parent finishes its update pass and
its effects, then each changed child renders once with its final props. In 1.x,
the child rendered before the parent's effects.

Check parent effects that read a child's rendered output. Read it after the
child has updated, or have the child report the value with an event. An update
forced with `host().flushSync()` still renders children before the parent's
effects.

## Behavior to Know When You Observe the DOM

These rules came with the faster update path in 1.2 and hold in 2.0. They only
matter to code that relied on details of how Naos writes to the DOM. The links
lead to the full rules.

* **Shared abort reason.** Every signal Naos aborts has the same `AbortError`
  object as its reason. Check `signal.aborted` or the error's name, not its
  identity. See [Events](authoring.md#events).
* **Fewer mutation records.** Bindings whose sources didn't change don't run, and
  list rows and child props skip equal values. A `MutationObserver` sees fewer
  records. See [State](authoring.md#state).
* **One render per child.** A child that receives several props in one parent
  update renders once, not once per prop. See [Props](authoring.md#props).
* **Lists own their container.** Don't add, remove or reorder the children of an
  element a keyed list renders into. See
  [List rows and their container](authoring.md#list-rows-and-their-container).
* **Row listeners are installed once.** A `once` listener fires once per row, and
  updating a row doesn't abort the signal of a handler that is still running.
* **Rows don't undo outside changes.** If other code changes a row's
  attribute or the prop of a child component in it, the change stays until the
  parent's value changes.
* **`function` handlers can move with their element.** A component whose
  `function (event) {}` handlers use neither `arguments` nor a direct `eval()`
  stays connected when a list moves it with `moveBefore()`. See
  [Effects and host lifecycle](authoring.md#effects-and-host-lifecycle).

## Trusted Types

If your pages enforce `require-trusted-types-for 'script'`, configure the
[Naos template policy](security.md#trusted-types) even if you never set
`domBackend`. Since 1.3, the default output also creates templates for larger
static subtrees.
