import { event, formControl, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form-field.css?inline"

export type TextFieldProps = {
  error?: string
  field?: string
  label?: string
  name?: string
  type?: string
  value?: string
}

export const options = {
  // The browser submits a form-associated element under its `name` attribute.
  reflect: ["name"],
  styles: [css],
} satisfies ComponentOptions

export function TextField({
  error = "",
  field = "",
  label = "",
  name = "",
  type = "text",
  value = "",
}: TextFieldProps = {}) {
  const edit = event<string>("field-edit")
  const form = formControl({ value: () => value })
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
        type={type}
        value={value}
        onInput={(event) => edit.emit((event.currentTarget as HTMLInputElement).value)}
      />
      <p class="field-error">{error}</p>
    </div>
  )
}
