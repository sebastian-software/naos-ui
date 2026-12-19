# Requests For Comments

This directory contains product and implementation RFCs that are broader than a
single ADR. RFCs can introduce milestone plans, package proposals, component
sets, and phased execution plans.

## Index

Each entry ends with its status. "Unreleased" means the work is on `main`
but not yet in a tagged release; the latest is 1.1.0.

* [RFC 0001: Naos Primitives Package](0001-naos-primitives-package.md) — Implemented (1.0.0)
* [RFC 0002: Zag-Backed Primitives Roadmap](0002-zag-backed-primitives-roadmap.md) — Historical; superseded by RFC 0010
* [RFC 0003: Naos Theme Package](0003-naos-theme-package.md) — Draft
* [RFC 0004: Component Instance Factory Semantics](0004-component-instance-factory-semantics.md) — Implemented (Option B)
  * [Review: RFC 0004 (independent assessment)](0004-component-instance-factory-semantics-review.md)
* [RFC 0005: Native Context Request for Compound Primitives](0005-native-context-request-primitives.md) — Partially implemented
* [RFC 0006: Naos Router Package](0006-naos-router-package.md) — Implemented (1.0.0)
* [RFC 0007: Overlay Portal Kernel](0007-overlay-portal-kernel.md) — Partially implemented
* [RFC 0008: Presence Transition Lifecycle](0008-presence-transition-lifecycle.md) — Partially implemented
* [RFC 0009: Shared Runtime Kernel for Generated Components](0009-shared-runtime-kernel.md) — Partially implemented
* [RFC 0010: Migrate Naos Primitives to Vercel UI SDK](0010-ui-sdk-primitives-migration.md) — Implemented on `main`, unreleased
* [RFC 0011: List Virtualization](0011-list-virtualization.md) — Implemented (phases 1–3) on `main`, unreleased
* [RFC 0012: Data-Backed Collections and Async Paging](0012-data-backed-collections-and-async-paging.md) — Implemented on `main`, unreleased
* [RFC 0013: Grids, Sparse Paging, Scaled Scrolling, and Virtualization Modes](0013-grids-sparse-paging-scaled-scrolling-and-modes.md) — Partially implemented (slices 4.1, 4.2)

## Status Maintenance

Update an RFC's status line, and this index, in the PR that ships or drops the
work. Use Draft, Accepted, Partially implemented, Implemented, or Historical,
and name the release or PRs that shipped it.
