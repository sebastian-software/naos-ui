# `@naos-ui/compiler`

`@naos-ui/compiler` is the thin Node.js boundary around the native Naos
compiler core. It resolves the matching platform-native binding, exposes
`transformComponent()` and `renderDeclarativeShadowDom()`, and reports
structured diagnostics.

**Stability: preview.** Follows semver throughout 2.x; `transformComponent()`
is the stable integration point for custom toolchains, and result shapes only
grow additively within 2.x.

```ts
import { readFileSync } from "node:fs"
import { transformComponent } from "@naos-ui/compiler"

const result = transformComponent({
  domBackend: "auto", // "imperative" is the default; "template" is strict.
  filename: "counter.wc.tsx",
  source: readFileSync("counter.wc.tsx", "utf8"),
})
result.code // compiled Custom Element module: plain JavaScript (ESM)
```

`result.code` is JavaScript: TypeScript copied from handler, effect, and
callback bodies is erased in place, so `result.map` still lines up. It imports
`@naos-ui/runtime/internal` (plus `@naos-ui/virtual` and `@naos-ui/motion` when
the component uses them) by bare specifier, so a browser loads it through a
bundler or an import map.

`domBackend: "template"` serializes an eligible complete component into a
lazy per-module `HTMLTemplateElement`, clones it for each instance, and keeps
handles only for dynamic holes. `"auto"` chooses that output only if its raw
generated module is at least 5% smaller; parser-sensitive shapes and
control-flow/list components remain wholly imperative for now. The default is
`"imperative"` while the backend is rolled out.

The Trusted Types policy below applies whenever the generated module calls
`createTemplate()`. That is not limited to the template backend: imperative
output also hoists static subtrees of three or more elements into a shared
template. When an application enforces Trusted Types, configure its own policy
before connecting any Naos component, with `verifyTemplateHtml` as its
`createHTML`:

```ts
import { configureTemplateHtmlPolicy, verifyTemplateHtml } from "@naos-ui/runtime"

configureTemplateHtmlPolicy(
  trustedTypes.createPolicy("app-naos", { createHTML: verifyTemplateHtml }),
)
```

Naos never creates a Trusted Types policy itself. `verifyTemplateHtml` accepts
only the HTML that Naos is initializing for a compiled template at that moment
and throws for any other call, so the policy is not a general string-to-HTML
conversion even if other code gets hold of it. Generated code passes its
static HTML to the runtime as a tagged template literal without substitutions,
and the runtime rejects plain strings, so runtime data cannot reach the
template parser. Template output from an older compiler passes a plain
string and must be recompiled.

See the [API reference](https://github.com/sebastian-software/naos-ui/blob/main/docs/api-reference.md)
and [native distribution notes](https://github.com/sebastian-software/naos-ui/blob/main/docs/native-distribution.md).
