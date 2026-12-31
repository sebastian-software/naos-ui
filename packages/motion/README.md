# `@naos-ui/motion`

`@naos-ui/motion` provides framework-free motion primitives for Naos
components: spring timing helpers and presets, FLIP layout utilities,
animation-wait helpers, and `prefers-reduced-motion` awareness, all built on
the Web Animations API.

**Stability: preview.** Follows semver throughout 2.x; breaking changes wait for
a major release. The deprecated `springMotionToken()`,
`springMotionTokenClassName()` and `springMotionTokenCss()` are not part of that
promise and go away in 3.0.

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

See the [API reference](https://github.com/sebastian-software/naos-ui/blob/main/docs/api-reference.md#naos-uimotion)
for every export and the [presence and transition lifecycle RFC](https://github.com/sebastian-software/naos-ui/blob/main/docs/rfcs/0008-presence-transition-lifecycle.md)
for the motion design direction.
