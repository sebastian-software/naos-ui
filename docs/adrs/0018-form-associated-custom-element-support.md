# ADR 0018: Form-Associated Custom Element Support

Status: Accepted

Weight: P1

## Context

Naos targets platform-native Custom Elements. That makes native form
participation a product direction, not only a convenience feature. A primitive
such as a text field, checkbox, toggle, select trigger, or segmented control
should eventually be able to submit values with a surrounding `<form>`, reset
with that form, report constraint validity, and react to form-disabled state.

Shadow DOM creates a boundary here. Native controls rendered inside a component
shadow root are not automatically submitted by an ancestor light-DOM form.
Declarative Shadow DOM improves early rendering, but it does not solve form
participation. React-inspired form actions solve submission orchestration, but
they do not make a custom control behave like a browser form control.

The browser-facing feature for this is Form-Associated Custom Elements through
`static formAssociated = true`, `attachInternals()`, `ElementInternals`, and
the form lifecycle callbacks. Naos needs to expose that capability without
leaking the full browser API into ordinary component authoring.

## Decision

Treat form-associated element support as an experimental compiler capability
for custom controls. Do not infer it from JSX that happens to render an
`<input>` or other native control.

The first shipped authoring shape has one explicit body helper:

* `formControl()` is compiler-known static authoring syntax.
* The presence of `formControl()` tells the compiler to generate a
  form-associated custom element.
* The helper describes how authored state maps to browser form semantics.

The current experimental shape is:

```tsx
import { formControl, state } from "@naos-ui/core"

export type TextFieldProps = {
  disabled?: boolean
  name?: string
  value?: string
}

export function TextField({
  disabled = false,
  name = "",
  value = "",
}: TextFieldProps = {}) {
  const currentValue = state(value)

  const field = formControl({
    value: () => currentValue(),
    reset: () => currentValue.set(value),
    disabled,
  })
  void name
  void field

  return (
    <input
      part="control"
      disabled={disabled}
      value={currentValue()}
      onInput={(event) => {
        const input = event.currentTarget as HTMLInputElement
        currentValue.set(input.value)
      }}
    />
  )
}
```

A component chooses one `formControl()` binding per host. Its value callback
supplies a string, a file, named entries in a `FormData` object, or `null`.
For example, a tags field can append each tag under the same field name.

## Validation and restoration

The generated element calls `attachInternals()` once. The form handle exposes
that instance so an authored field can read associated labels, forward native
validity methods, and implement its own constraints and messages. The optional
`validate(internals)` callback sets validity flags, message, and focus anchor.
A field with a synchronous property API can use `form.sync()` to make its
current submission and validity immediately observable to the caller.

The generated form-associated class forwards the native form and validation
API to its internals. It owns the persistent custom message set through
`setCustomValidity()`. Clearing that message restores the component's
constraints immediately. A validator may return its focus anchor for use
with custom messages.

Submission and restoration have different consumers. A tags field submits
repeated entries to the server and gives the browser a serialized list to
restore when navigating back. The optional `state()` callback supplies the
second argument to `setFormValue`. `restore(state, mode)` receives the state
and restoration mode from the browser. The component owns its state's format
and how it handles data from an older version.

The existing reset callback restores the field's defaults. The disabled
binding includes disabled fieldsets. Declarative Shadow DOM and the form
binding can be used independently.

## Alternatives

* Keep form-heavy primitives on slotted native light-DOM controls forever.
* Infer form association whenever a component renders an `<input>`.
* Expose raw `ElementInternals` through `host()` and let authors wire browser
  form APIs manually.
* Build a complete validation and form state library before supporting custom
  controls.
* Implement form actions before custom-control participation and leave Shadow
  DOM controls unable to submit values.

## Consequences

The compiler connects browser lifecycle callbacks to authored field behavior.
The runtime has no form-specific validation policy. Browser coverage needs to
exercise reset, disabled fieldsets, native validation and history navigation
as well as repeated submission entries. An existing field can retain its tag,
property semantics and registration entry when it adopts a compiled base.

## Addendum (December 2026): Preview

`formControl()` and `formControlKey` move from the Experimental to the Preview
tier, so their API follows semver. The sections above describe the experimental
phase and stay as they were.

* The missing browser coverage exists. `examples/counter/tests/form-restore.spec.ts`
  leaves a page and comes back in Chromium, Firefox and WebKit. It checks that
  the page loaded again and that the browser passed the saved state to the
  control. A form-associated element written by hand runs next to the compiled
  ones and behaves the same.
* The compiler now rejects what it used to accept without keeping it: a second
  `formControl()` in a component, `formControl()` and the other setup helpers
  outside the statements of the component body, and a `disabled` option that is
  not a boolean prop.
* The rest of the API is unchanged.

## Related Milestones

Post-v0.1 forms, M22
