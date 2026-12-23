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

`@naos-ui/primitives` has no form controls. Use native inputs with a `<label>`,
or a component library such as
[`htmlplus`](https://github.com/sebastian-software/htmlplus).

A component you write with `formControl()` is form-associated: it submits
through `ElementInternals`, resets, and follows a disabled fieldset. You own its
accessible name. A `<label for>` outside the component, or an `aria-label` on the
host element, doesn't name a control inside the shadow root, so take a `label`
prop or a slot and render it next to the control.

Every overlay takes its trigger's text from its `label` prop. Without one it
falls back to a generic name such as "Open dialog" or "Options". Always set it.

## Keyboard

Menu and context menu move between items with the arrow keys, Home and End, and
jump to an item as you type, using `@ui-sdk/core`. Enter and Space activate the
highlighted item. Shift+F10 opens a context menu from its trigger.

Escape closes every overlay, one layer at a time when they are nested. The
browser tests in `examples/counter/tests/` check the keyboard behavior of the
dialog, popover, dropdown, menus, tooltip and hover card.

## Focus

- `<naos-dialog>` uses a native `<dialog>` with `showModal()`: the page
  behind it is inert, focus stays inside, and Escape closes it. Focus returns
  to the trigger, also in browsers that don't restore it themselves. Page
  scrolling is locked while a modal dialog is open. A non-modal dialog
  closes on Escape too.
- A hover card stays open while focus moves between its trigger and the
  card, so keyboard users can reach links and buttons inside it. The
  trigger's `aria-describedby` points at the card.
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

Menu and context menu keep focus on the menu itself and point
`aria-activedescendant` at the highlighted item. Items are authored in light DOM,
where an ID reference from inside the shadow root can't reach them, so the
primitives set `ariaActiveDescendantElement` where the browser supports it. In
browsers without that property they fall back to the ID, which assistive
technology can't resolve across the shadow boundary.

## Motion

`@naos-ui/motion` and the primitives' enter and exit animations follow
`prefers-reduced-motion` by default. Dialog, popover, tooltip and hover card
also turn off their CSS transitions under reduced motion, and the router skips
view transitions.

## Language and Built-In Text

The only accessible text the primitives write themselves is in toasts: the close
button's "Dismiss" and "Dismiss notification". `naos-toast` and
`naos-toast-root` take an `i18n` property with replacements; keys you leave out
stay English. The
[API reference](../sites/docs/app/routes/reference/api.mdx#language-and-text)
lists the keys.

## Testing

Keyboard, focus and role checks run as Playwright tests in
`examples/counter/tests/` against Chromium, Firefox and WebKit, plus
`happy-dom` unit tests in `packages/primitives`. There are no automated axe
checks and no screen reader testing yet. Test your own pages with a screen
reader before relying on a primitive.
