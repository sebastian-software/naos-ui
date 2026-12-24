import { event, formControl, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form-field.css?inline"

export type TextAreaFieldProps = {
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

export function TextAreaField({
  error = "",
  field = "",
  label = "",
  name = "",
  value = "",
}: TextAreaFieldProps = {}) {
  const edit = event<string>("field-edit")
  const form = formControl({ value: () => value })
  void form
  void name

  return (
    <div class={error ? "field field--invalid" : "field"} data-field={field}>
      <label class="field-label" for="control">
        {label}
      </label>
      <textarea
        class="control"
        id="control"
        value={value}
        onInput={(event) => edit.emit((event.currentTarget as HTMLTextAreaElement).value)}
      ></textarea>
      <p class="field-error">{error}</p>
    </div>
  )
}
