# Architecture Decision Records

This directory records major Naos architecture decisions in English. ADRs are
sorted by architectural weight so foundational constraints are easier to review
than chronological trivia.

## Weight Scale

* **P0**: foundational decisions that constrain the whole project.
* **P1**: major API or compiler direction.
* **P2**: conventions and implementation guidance.

## Weighted Index

Each entry ends with its status. The ADR's own status line has the details.

### P0: Foundational Decisions

* [ADR 0001: Platform-Native Web Components](0001-platform-native-web-components.md) — Accepted
* [ADR 0002: Rust-Owned Compiler Semantics](0002-rust-owned-compiler-semantics.md) — Accepted
* [ADR 0003: TypeScript Authoring Boundary](0003-typescript-authoring-boundary.md) — Accepted
* [ADR 0004: No Framework Runtime](0004-no-framework-runtime.md) — Accepted, revised by RFC 0009
* [ADR 0005: Static Analyzability Over JavaScript Generalism](0005-static-analyzability-over-js-generalism.md) — Accepted
* [ADR 0023: Oxlint-Enforced Dependency Boundaries](0023-oxlint-enforced-dependency-boundaries.md) — Accepted

### P1: Major API And Compiler Direction

* [ADR 0006: Signals And Effects Model](0006-signals-and-effects-model.md) — Accepted
* [ADR 0007: Remix v3 Web Composition Inspiration](0007-remix-v3-web-composition-inspiration.md) — Accepted
* [ADR 0009: OXC AST Analysis Before API Expansion](0009-oxc-ast-analysis-before-api-expansion.md) — Accepted
* [ADR 0010: Declarative Shadow DOM Output And Hydration](0010-declarative-shadow-dom-output-and-hydration.md) — Accepted
* [ADR 0011: v0.1 Public API Surface](0011-v0-1-public-api-surface.md) — Accepted; `on()` form superseded by ADR 0021
* [ADR 0012: Palamedes-Style Native Distribution](0012-palamedes-style-native-distribution.md) — Accepted
* [ADR 0013: Tiny Runtime Boundary](0013-tiny-runtime-boundary.md) — Accepted, revised by RFC 0009
* [ADR 0015: CSS And Declarative Shadow DOM Contract](0015-css-and-dsd-contract.md) — Accepted, revised by #149
* [ADR 0016: Diagnostics And Source Maps](0016-diagnostics-and-source-maps.md) — Accepted
* [ADR 0017: Theme Package And Token Boundary](0017-theme-package-and-token-boundary.md) — Accepted, not implemented
* [ADR 0018: Form-Associated Custom Element Support](0018-form-associated-custom-element-support.md) — Accepted
* [ADR 0019: Canonical Public Release Inventory](0019-canonical-public-release-inventory.md) — Accepted
* [ADR 0020: Owned Compiler IR Lowered From OXC AST](0020-owned-compiler-ir-lowered-from-oxc-ast.md) — Accepted
* [ADR 0021: JSX Event Attributes Own Listener Names](0021-jsx-event-attribute-owns-listener-name.md) — Accepted
* [ADR 0022: Package-Stable Tag Names And Registration](0022-package-stable-tag-names-and-registration.md) — Accepted
* [ADR 0026: In-House List Virtualization Engine And Size Budget](0026-in-house-virtualization-engine.md) — Accepted
* [ADR 0027: Control-Flow Retention And Component Boundaries](0027-control-flow-retention-and-component-boundaries.md) — Accepted

### P2: Conventions And Implementation Guidance

* [ADR 0008: Primitive Contracts With Parts, Slots, And Data State](0008-primitive-contracts-parts-slots-data-state.md) — Accepted
* [ADR 0014: Minimal CLI Scope](0014-minimal-cli-scope.md) — Accepted
* [ADR 0024: Public API Naming And Lifecycle Ownership](0024-public-api-naming-and-lifecycle-ownership.md) — Accepted
* [ADR 0025: WASM Compiler Build As Fallback Tier And Playground Engine](0025-wasm-compiler-build.md) — Accepted

## ADR Template

Each ADR uses this structure:

* Status
* Weight
* Context
* Decision
* Alternatives
* Consequences
* Open Questions, when the decision intentionally leaves follow-up API details
  unresolved
* Related Milestones

## Maintenance Rules

* Add ADRs for decisions that change public authoring, generated output,
  compiler architecture, or dependency/runtime policy.
* Do not add ADRs for routine implementation details unless they create a
  durable constraint.
* Keep decisions in English and link each ADR to the relevant milestone.
* When a later ADR or RFC changes a decision, add a `Revised by:` or
  `Superseded by:` line under the status instead of rewriting the decision,
  and update the status in this index.
