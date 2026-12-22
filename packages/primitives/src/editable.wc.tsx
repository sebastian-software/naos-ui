import {
  event,
  formControl,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { bindEditable } from "./internal/behavior/editable.js"
import { fillText } from "./internal/behavior/i18n.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { syncRequiredValidity } from "./internal/behavior/validity.js"
import css from "./editable.wc.css?inline"

/** Text an editable renders, for an app in another language (#307). */
export type NaosEditableI18n = {
  /** The edit button's text. Default `"Edit"`. */
  edit: string
  /** The save button's text. Default `"Save"`. */
  save: string
  /** The cancel button's text. Default `"Cancel"`. */
  cancel: string
  /** The preview's and edit button's accessible name; `{label}` is the label. Default `"Edit {label}"`. */
  editLabel: string
  /** The save button's accessible name; `{label}` is the label. Default `"Save {label}"`. */
  saveLabel: string
  /** The cancel button's accessible name; `{label}` is the label. Default `"Cancel {label}"`. */
  cancelLabel: string
  /** The message a required, empty editable reports. Default `"Please fill out this field."`. */
  valueMissing: string
}

export type NaosEditableProps = {
  disabled?: boolean
  i18n?: Partial<NaosEditableI18n>
  label?: string
  maxLength?: number
  name?: string
  placeholder?: string
  readOnly?: boolean
  required?: boolean
  submitMode?: "enter" | "blur" | "both" | "none"
  value?: string
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosEditable({
  disabled = false,
  i18n,
  label = "Editable",
  maxLength = 120,
  name = "",
  placeholder = "Edit value",
  readOnly = false,
  required = false,
  submitMode = "both",
  value = "",
}: NaosEditableProps = {}) {
  const current = state(value)
  const editing = state(false)
  const controller = state<ReturnType<typeof bindEditable>>(null)
  const changed = event<{ value: string }>("naos-change")
  const editChanged = event<{ edit: boolean }>("naos-edit-change")
  const submitted = event<{ value: string }>("naos-submit")
  const canceled = event<{ value: string }>("naos-cancel")
  const form = formControl({
    value: () => current() || null,
    reset: () => controller()?.reset(value),
    // The inner input's `required` isn't part of the outer form (#302).
    validate: (internals: ElementInternals) =>
      syncRequiredValidity(
        internals,
        required && !readOnly && current() === "",
        i18n?.valueMissing || "Please fill out this field.",
        host().root.querySelector(editing() ? "[part~='input']" : "[part~='preview']"),
      ),
    disabled,
  })
  void form
  void name
  void submitMode

  onConnected(() => {
    // `.value` follows the text and applies later writes (#301).
    installLiveProperty(host().element, "value", {
      get: () => current(),
      set(next) {
        current.set(next == null ? "" : String(next))
        // Update the submitted value and validity now, like a native control.
        host().flushSync()
      },
    })
    const component = host<NaosEditableProps>()
    controller.set(
      bindEditable({
        root: component.root,
        signal: component.signal,
        disabled: () =>
          Boolean(
            host<NaosEditableProps>().element.matches(":disabled") ||
            host<NaosEditableProps>().props.readOnly,
          ),
        value: current,
        editing,
        submitMode: () => host<NaosEditableProps>().props.submitMode ?? "both",
        change(next) {
          current.set(next)
          changed.emit({ value: next })
        },
        edit(next) {
          editing.set(next)
          editChanged.emit({ edit: next })
        },
        submit(next) {
          submitted.emit({ value: next })
        },
        cancel(next) {
          canceled.emit({ value: next })
        },
      }),
    )
  })
  onDisconnected(() => {
    controller.set(null)
  })

  return (
    <section
      part="root"
      data-scope="editable"
      data-part="root"
      data-state={editing() ? "edit" : "preview"}
      data-empty={current().trim() === "" || undefined}
      data-disabled={disabled || undefined}
      data-readonly={readOnly || undefined}
      data-value={current()}
    >
      <label
        id="editable-label"
        data-scope="editable"
        data-part="label"
        part="label"
        {...{ for: "editable-input" }}
      >
        {label}
      </label>
      <div data-scope="editable" data-part="area" data-focus={editing() || undefined} part="area">
        <span
          data-scope="editable"
          data-part="preview"
          aria-label={fillText(i18n?.editLabel ?? "Edit {label}", label)}
          aria-disabled={disabled || undefined}
          aria-readonly={readOnly || undefined}
          tabindex={disabled || readOnly ? undefined : 0}
          data-placeholder-shown={current().trim() === "" || undefined}
          hidden={editing()}
          part="preview"
        >
          {current() || placeholder}
        </span>
        <input
          id="editable-input"
          aria-label={label}
          data-scope="editable"
          data-part="input"
          hidden={!editing()}
          placeholder={placeholder}
          required={required}
          {...{ maxlength: maxLength, readonly: readOnly }}
          part="input"
          value={current()}
          disabled={disabled}
        />
      </div>
      <div data-scope="editable" data-part="control" part="control">
        <button
          data-scope="editable"
          data-part="edit-trigger"
          type="button"
          aria-label={fillText(i18n?.editLabel ?? "Edit {label}", label)}
          hidden={editing()}
          disabled={disabled || readOnly}
          part="edit"
        >
          {i18n?.edit ?? "Edit"}
        </button>
        <button
          data-scope="editable"
          data-part="submit-trigger"
          type="button"
          aria-label={fillText(i18n?.saveLabel ?? "Save {label}", label)}
          hidden={!editing()}
          disabled={disabled || readOnly}
          part="submit"
        >
          {i18n?.save ?? "Save"}
        </button>
        <button
          data-scope="editable"
          data-part="cancel-trigger"
          type="button"
          aria-label={fillText(i18n?.cancelLabel ?? "Cancel {label}", label)}
          hidden={!editing()}
          disabled={disabled || readOnly}
          part="cancel"
        >
          {i18n?.cancel ?? "Cancel"}
        </button>
      </div>
    </section>
  )
}
