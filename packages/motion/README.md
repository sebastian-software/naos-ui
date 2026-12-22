# `@naos-ui/motion`

`@naos-ui/motion` provides framework-free motion primitives for Naos
components: spring timing helpers, motion design tokens, FLIP layout
utilities, animation-wait helpers, and `prefers-reduced-motion` awareness —
all built on the Web Animations API.

**Stability: experimental.** Under active design; breaking changes may land in
minor 1.x releases and are explicitly flagged in `CHANGELOG.md`.

```ts
import { prefersReducedMotion, spring } from "@naos-ui/motion"

const element = document.querySelector<HTMLElement>(".card")!
const timing = spring({ stiffness: 220, damping: 28 })
if (!prefersReducedMotion()) {
  element.animate(
    [
      { opacity: 0, transform: "translateY(8px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: timing.duration, easing: timing.easing }
  )
}
```

See the [presence and transition lifecycle RFC](https://github.com/sebastian-software/naos-ui/blob/main/docs/rfcs/0008-presence-transition-lifecycle.md)
for the motion design direction.
