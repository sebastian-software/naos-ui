# Agent Design Specs

The files in `specs/` are design specs written with coding agents while
planning larger changes in July 2026. They record the design as it was agreed
before implementation, so they are historical: the code, the ADRs and the
user guides describe current behavior.

| Spec                                                                                                       | Outcome                                                                                                               |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [Compiler AST-to-IR foundation](specs/2026-07-11-compiler-ast-ir-design.md)                                | Implemented; recorded in [ADR 0020](../adrs/0020-owned-compiler-ir-lowered-from-oxc-ast.md).                          |
| [JSX event attributes own listener names](specs/2026-07-11-jsx-event-name-design.md)                       | Implemented; recorded in [ADR 0021](../adrs/0021-jsx-event-attribute-owns-listener-name.md).                          |
| [Release-set single source](specs/2026-07-11-release-set-design.md)                                        | Implemented as `scripts/release-set.mjs`; recorded in [ADR 0019](../adrs/0019-canonical-public-release-inventory.md). |
| [Dependency boundary enforcement](specs/2026-07-12-dependency-boundary-enforcement-design.md)              | Implemented; recorded in [ADR 0023](../adrs/0023-oxlint-enforced-dependency-boundaries.md).                           |
| [Package-stable tag names, manifest and define guard](specs/2026-07-12-package-stable-tag-names-design.md) | Implemented; recorded in [ADR 0022](../adrs/0022-package-stable-tag-names-and-registration.md).                       |
| [Epic #123 delivery](specs/2026-07-12-epic-123-delivery-design.md)                                         | Delivery plan for epic #123, which is closed.                                                                         |

The status line inside each spec is the status at the time it was written.
