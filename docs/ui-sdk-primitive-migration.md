# Primitive migration matrix: Zag to UI SDK

> **Planning snapshot.** This matrix guided the migration from Zag to Vercel UI
> SDK, which landed on `main` in #205
> ([RFC 0010](rfcs/0010-ui-sdk-primitives-migration.md)). It describes the
> planned work, not current component behavior; see the
> [primitives README](../packages/primitives/README.md).
>
> Two things below are out of date. Zag is gone: `internal/zag/*`, its
> machine service and the `@zag-js/*` dependencies were removed in #205, and
> shared behavior now lives in `src/internal/behavior` and
> `src/internal/ui-sdk`. The fieldset bug the lab found (form values lost
> after a fieldset is disabled and re-enabled) is fixed; the
> "a disabled fieldset disables a compiled form control without overwriting its
> own state" test in `examples/counter/tests/form-control.spec.ts` covers it.
> The form, selection and display families were later removed from
> `@naos-ui/primitives` (#587).

Planning snapshot: Naos 1.1.0 and `@ui-sdk/core` / `@ui-sdk/web` 0.1.0-beta.14, as inspected in `experiments/ui-sdk` and SDK source. The target is UI SDK, with Zag retiring after its last consumer migrates; plain native controls can remain. The lab’s recommendation to retain Zag is historical assessment, not the current direction. Migrate incrementally, using existing implementations as the behavioral oracle until each family passes its gates.

## Contract and integration rules

- Preserve every exported Naos tag, subpath, generated declaration and manifest entry; attributes/properties, defaults, slots, parts, CSS hooks, event names, detail, bubbling/composition and ordering are defined by the current sources and consumer tests. Treat intentional changes as explicit release decisions, not incidental SDK differences.
- For form-associated components, preserve the form participation, validity, disabled behavior, reset, restoration and submission actually provided by each current component; trace each contract before porting it. The lab found both implementations lose form value after a fieldset is disabled and re-enabled: record and fix separately, with an explicit behavior decision, rather than treating this as proof of correctness.
- The primitive build records `usesDeclarativeShadowDom: false` for every primitive. The runtime/compiler have DSD support elsewhere, but that does not establish a primitive hydration contract. Test pre-upgrade and reconnect behavior for the pilot; investigate DSD separately before treating it as a supported primitive feature or introducing it.
- Naos owns custom-element lifecycle and public surface; an SDK component or core behavior owns each interaction, never two competing layer managers. Mount once per connection, synchronize changing props and slotted children, dispose observers/listeners/timers once on disconnect, and restore a functional instance on reconnect. `internal/zag/service.ts` currently stops state/root effects and bindable cleanup; match externally observable cleanup, not its implementation.
- Public SDK component entry points are `@ui-sdk/core/<name>` for behaviors and `@ui-sdk/web/<name>` for registering the SDK's own custom elements. Web entries are side-effectful, supply their own tag/part composition, and need translation within Naos; they are not drop-in Naos tags. Use only published exports, pin compatible core/web versions, check registration collisions, and avoid undocumented internal paths. Core's `renderer`, `testing`, `date`, `number`, `async-options`, and page-level `overlays`/`shortcuts` are utilities or infrastructure, not component equivalents.
- Lab evidence: SDK popover passed five non-modal Chromium/WebKit cases; modal, full API, styling and DSD were not assessed. The hybrid dismissal layer failed settled Escape because Zag cancels it; do not combine managers. SDK select covered a narrow plain-label form slice, omitting style hooks and open events. The shadow-root splitter missed mouse drag due to document-level retargeting; a composed-path diagnostic fixed that probe only. Firefox could not launch; touch, closed roots and assistive technology remain unverified. Standalone popover 31,251 vs 52,113 gzip bytes; select 33,255 vs 67,870; joint pair 44,574 vs 73,267. Measurements are lab builds, not portfolio budgets.

## Matrix

SDK paths below mean both `@ui-sdk/core/<path>` and, where listed, `@ui-sdk/web/<path>`. An available name is a candidate, not a proven equivalent. The rows cover all 44 components distributed by `packages/primitives/scripts/build-primitives.mjs`. Row test prompts are investigation targets; confirm each against its current source and callers before calling it an existing contract. New behavior needs a separate decision.

| Naos family / exported elements | SDK candidate | Preserve and verify before replacement |
| --- | --- | --- |
| `button`, `button-group` | `button`; no dedicated button-group equivalent | Current button renders `type="button"`, emits `naos-press` with its variant and supports disabled, label/icon slots and parts. Preserve those; submit/reset would be new behavior. Retain native button/group structure where suitable. |
| `field` | `field`, `label` | Label, description and error association across shadow boundaries, required/invalid/disabled propagation; form integration remains Naos-owned. |
| `accordion`, `accordion-item` | `accordion` | Item discovery and dynamic mutations, single/multiple selection, collapsibility, orientation, disabled items, keyboard and change events. |
| `collapsible` | `collapsible` | Controlled/uncontrolled open, slot composition, focus, presence and transition timing. |
| `avatar` | `avatar` | Image load/error/fallback timing, accessible naming, dynamic source and disconnect. |
| `checkbox`, `switch` | `checkbox`, `switch` | Checked/indeterminate semantics, keyboard, form value/reset/validity, disabled fieldset and event counts. |
| `radio-group`, `radio` | `radio` | Named options, roving focus and arrows, disabled options, value/default, form reset and events. |
| `toggle`, `toggle-group`, `toggle-item` | `toggle` (also exports toggle-group) | Pressed state; group single/multiple and deselection semantics, dynamic items, keyboard and events. Keep group behavior if SDK toggle composition cannot match. |
| `segmented-control`, `segmented-item` | `segmented-control` | Selection, focus and disabled items; preserve its distinct public contract rather than assuming radio or toggle parity. |
| `tabs`, `tab`, `tab-panel` | `tabs` | Tab/panel association, dynamic children, orientation, automatic/manual activation, focus, disabled, selection and mounted content. |
| `select`, `select-item` | `select` | Rich slotted content, item mutation, selection/open events, keyboard/typeahead, disabled, parts, form, focus and reset. Lab covers only plain labels and a narrow form slice. |
| `combobox`, `combobox-item` | `combobox`, possibly `autocomplete` | Input/query vs selected value, filtering, item updates, keyboard, focus, popup, rich labels, form and events. Verify rather than assume equivalent filtering policy. |
| `listbox`, `listbox-item` | `listbox` | Selection mode, typeahead, active option, focus, disabled/dynamic items and change events. |
| `menu`, `menu-item`, `dropdown`, `context-menu` | `menu` including its context-trigger; `popover` or `collapsible` for dropdown | Compare each current contract: menu and context-menu use Zag menu; context-menu can use the SDK menu context-trigger. Dropdown is a separate Naos disclosure with trigger, panel, Escape/outside close and focus return; it is not necessarily a menu. SDK `trigger-menu` is for inline text triggers such as @ and is not the dropdown equivalent. Verify any proposed submenu or additional keyboard behavior separately. |
| `popover`, `dialog`, `hover-card`, `tooltip` | `popover`, `dialog`, `hover-card`, `tooltip` | Controlled state, triggers, nested overlays, focus restoration, Escape/outside press, modal focus trap and scroll lock where applicable, delays, placement, presence, slots/parts and events. Full modal/DSD parity remains untested. |
| `toast`, `toast-root` | `toast` (and page-level `overlays` if needed) | Queue ownership, deduplication, timing/pause, close reason, announcement/live region, multiple roots, lifecycle and public events. `overlays` is infrastructure, not a toast component. |
| `number-input` | `number-input` | Parsing/formatting, min/max/step, keyboard and spin buttons, incomplete input, locale, value and form reset. |
| `slider` | `slider` | Min/max/step, pointer and keyboard interaction including orientation/RTL, value/ARIA, form and events; test shadow retargeting. |
| `rating-group` | `rating` | Precision, hover vs committed value, keyboard, clear/read-only/disabled states, form/reset and accessible label. |
| `pin-input` | `otp-input` | Length, paste, focus movement, deletion, masking, input mode, completion, value and form/reset; names differ and parity is unproven. |
| `tags-input` | `combobox` multiple/chips as a candidate; no direct tags-input entry | Compare free-form creation, duplicates, removal, input and highlight events, invalid reason and submitted value against current source. SDK `token-input` is an inline text-and-atomic-token editor, not a direct tags-input equivalent; combobox chips require proof of free-form parity or a Naos adapter. |
| `file-upload` | `file-input` | Accept/multiple, drag/drop, rejection and limits, selected files, form data, keyboard and accessibility. A file input candidate does not establish upload/drop parity. |
| `date-picker` | `date-picker`, `calendar`, `date-input`; core `date` utility | Date parsing/serialization, locale, calendar navigation, constraints, time zone, popup and form/reset. Map `@internationalized/date` semantics explicitly before changing types. |
| `editable` | No dedicated editable entry; possible `input` plus native controls | Preserve view/edit transitions, submit/cancel, focus and keyboard, validation, events and form. Retain existing behavior until an adapter proves parity. |
| `progress` | `progress` | Value/max, indeterminate state, accessible value text and dynamic update; native `<progress>` is a candidate only if the public hooks and semantics survive. |

Native HTML controls (`button`, `input`, `progress`, labels and form elements) remain valid implementation building blocks. They are not SDK components and must still pass the Naos public contract. Item elements are public components even where they only provide data to a parent. Internal `behavior/*`, `internal/zag/*`, `scope`, `props`, and the machine service are noncomponent implementation APIs; delete only after tracing all consumers and retaining needed presence/context behavior.

## Order and gates

1. Capture current package exports, generated declarations/manifest and representative consumer fixtures; record baseline tests, package sizes and the supported browser matrix. Establish automated black-box comparisons against existing components, including dynamic property/slot mutation and reconnect. No weakening of existing tests.
2. Prove a vertical slice: popover with the complete Naos contract, including current nested-overlay behavior, focus, cleanup and styles; assess DSD separately; then select with rich items and native form boundary. Resolve SDK ownership and any shadow retargeting issues before expanding. Treat the lab as evidence, not production code.
3. Migrate low-coupling families (avatar, progress, button/field, disclosure and tabs), then form controls and collections, then overlays, date/file and remaining custom families. Each batch ships only after its own parity checks and downstream builds. Keep unsupported equivalents on their existing implementation until a deliberate adapter is proven.
4. Run primitive build/type checks and existing suite, consumer tests, browser interaction and accessibility checks on supported engines. Include keyboard, pointer/touch, focus, accessible name/state, disabled/invalid, reset/submission and connect-disconnect-reconnect as relevant; use actual browsers for shadow DOM, forms and DSD. Check no test count silently shrank. Measure representative standalone and shared bundles; compare with recorded baseline and require an explicit size tradeoff decision.
5. Remove Zag helpers and package dependencies only after dependency tracing confirms no remaining users, then rerun full workspace checks, browser matrix, package build/export checks and size measurements. Review release compatibility and retain a rollback path per batch.

## Terra: first implementation slice

Own the popover parity slice in `packages/primitives/src/popover.wc.tsx`, its CSS only where required, a narrowly scoped SDK integration helper if needed, and focused primitive/browser tests; coordinate package/build changes with the integrator. First derive a contract checklist from the existing component, helper, tests and callers. Implement a single SDK-owned interaction behind the same Naos API; do not use the known-failing hybrid layer. Derive supported modes from the current API, then test nested Escape/outside press, focus return, slotted trigger/content, changing attributes, presence, removal while open/reconnect and pre-upgrade behavior. Assess DSD as a separate proposed capability, not established parity. Compare event payload/count/order and styles with baseline in Chromium, WebKit and Firefox where available. Report any unsupported contract, precise failing case, bundle delta and decision needed; do not silently narrow behavior or declare parity on the five-case lab alone. Select is the next slice after this gate and should include fieldset reset/disable coverage.
