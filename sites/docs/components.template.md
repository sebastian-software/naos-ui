---
title: Components
description: Browse Naos Web Components and open their editable playground examples.
order: 2
---

# Components

The `@naos-ui/primitives` package ships {{count}} custom elements, covering dialogs, popovers, menus, hints and toasts. Choose an example to edit its source and try it. Tags listed together can be used in the same composition. For buttons and form controls, use native HTML or [`htmlplus`](https://github.com/sebastian-software/htmlplus).

{{examples}}

## Use a component in your app

Import a component to register its tag. For menus and toasts, import the parent and the child elements you use.

```ts
import "@naos-ui/primitives/dialog"
```

```html
<naos-dialog label="Delete draft" title="Delete this draft?">
  <p>You can’t undo this.</p>
</naos-dialog>
```
