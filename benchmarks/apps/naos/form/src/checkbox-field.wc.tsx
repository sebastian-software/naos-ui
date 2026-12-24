import { event, formControl, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form-field.css?inline"

export type CheckboxFieldProps = {
  error?: string
  field?: string
  label?: string
  name?: string
  value?: string
}

export const options = {
  // The browser submits a form-associated element under its `name` attribute.
  reflect: ["name"],
  styles: [css],
} satisfies ComponentOptions

export function CheckboxField({
  error = "",
  field = "",
  label = "",
  name = "",
  value = "",
}: CheckboxFieldProps = {}) {
  const edit = event<string>("field-edit")
  const form = formControl({ value: () => value || null })
  void form
  void name

  return (
    <div class={error ? "field field--invalid" : "field"} data-field={field}>
      <label class="field-label" for="control">
        {label}
      </label>
      <input
        class="control"
        id="control"
        type="checkbox"
        value="yes"
        checked={value === "yes"}
        onChange={(event) =>
          edit.emit((event.currentTarget as HTMLInputElement).checked ? "yes" : "")
        }
      />
      <p class="field-error">{error}</p>
    </div>
  )
}
