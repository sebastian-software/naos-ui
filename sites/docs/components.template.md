---
title: Components
description: Browse Naos Web Components and open their editable playground examples.
order: 2
---

# Components

The `@naos-ui/primitives` package ships {{count}} custom elements, including the parts of compound controls. Choose an example to edit its source and try the controls. Tags listed together can be used in the same composition.

{{examples}}

## Use a component in your app

Import a component to register its tag. For compound components, import the parent and the child elements you use.

```ts
import "@naos-ui/primitives/switch"
```

```html
<naos-switch name="updates" label="Email updates" checked></naos-switch>
```
