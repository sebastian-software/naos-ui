# Accessibility

This page describes what the primitives and the router do for accessibility
today and where the known gaps are. All primitives are experimental; see the
[primitives README](../packages/primitives/README.md) for the per-component
status.

## Your Own Components

Compiled components render the markup you write, so the usual rules apply:
use native elements where they exist, and give controls an accessible name.
Dynamic `aria-*` bindings keep `false` as `"false"` instead of removing the
attribute. ID references such as `aria-labelledby` and `<label for>` only
resolve within the same shadow root, so keep a label and its control in the
same component.

## Labels and Form Controls

The form primitives (checkbox, combobox, date picker, editable, file upload,
listbox, number input, pin input, radio group, rating group, segmented
control, select, slider, switch, tags input, toggle and toggle group) are
form-associated: they submit through `ElementInternals`, reset, and follow a
disabled fieldset.

Their accessible name comes from their own `label` prop (or attribute) or the
label slot, rendered inside the shadow root:

```html
<naos-checkbox name="terms" label="Accept the terms"></naos-checkbox>
<naos-switch name="alerts">Email alerts</naos-switch>
```

Current gaps, which keep these primitives experimental:

- A `<label for>` outside the component, or an `aria-label` on the host
  element, doesn't name the inner control. Use `label` or the slot instead.
- `<naos-field>` places its `label`, `hint` and `error` slots visually, but
  doesn't connect them to the slotted control.
- When you set no label, controls fall back to generic names such as
  "Checkbox", "Switch" or "Slider". Always set one.

## Keyboard

Each interactive primitive handles its own keyboard model. Tabs, radio group,
segmented control and toggle group use roving focus with the arrow keys, Home
and End. Accordion keeps every header button in the Tab order and also moves
focus between headers with the arrow keys, Home and End. Menu, context menu, select and listbox use arrow-key navigation and typeahead
from `@ui-sdk/core`; combobox uses arrow keys and filters through its text
input instead of typeahead. Slider, number
input and date picker use the `@ui-sdk/web` elements' keyboard handling.
Escape closes overlays. The browser tests in `examples/counter/tests/` check
it for dialog, popover, menu and the hover overlays.

## Focus

- `<naos-dialog>` uses a native `<dialog>` with `showModal()`: the page
  behind it is inert, focus stays inside, and Escape closes it. Focus returns
  to the trigger, also in browsers that don't restore it themselves. Page
  scrolling is locked while a modal dialog is open.
- Popover and menu return focus to their trigger when they close with
  Escape. After a click outside, popover, menu and dropdown take focus back
  to the trigger only if it was still inside the overlay or fell to the page
  body, so the field you clicked keeps focus.
- After a route change, the router moves focus to the route's `focusTarget`,
  then `[autofocus]`, `main`, the first heading, or the outlet, adding
  `tabindex="-1"` when the target isn't focusable. It updates
  `document.title`, but doesn't announce the change in a live region. See the
  [router README](../packages/router/README.md).

## Active Descendants Across Shadow Roots

Menu, select, combobox and listbox keep focus on one element and point
`aria-activedescendant` at the active option. When options are authored in
light DOM, an ID reference from inside the shadow root can't reach them, so
the primitives set `ariaActiveDescendantElement` where the browser supports
it. In browsers without that property they fall back to the ID, which
assistive technology can't resolve across the shadow boundary. Data-backed
and virtual items render in the same shadow root, so their ID references
work.

## Motion

`@naos-ui/motion` and the primitives' enter and exit animations follow
`prefers-reduced-motion` by default. Dialog, popover, tooltip and hover card
also turn off their CSS transitions under reduced motion, and the router
skips view transitions.

## Testing

Keyboard, focus and role checks run as Playwright tests in
`examples/counter/tests/` against Chromium, Firefox and WebKit, plus
`happy-dom` unit tests in `packages/primitives`. There are no automated axe
checks and no screen reader testing yet. Test your own pages with a screen
reader before relying on a primitive.
