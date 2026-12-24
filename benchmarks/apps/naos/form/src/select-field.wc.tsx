import { For, event, formControl, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form-field.css?inline"

export type SelectFieldProps = {
  choices?: string[]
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

export function SelectField({
  choices = [],
  error = "",
  field = "",
  label = "",
  name = "",
  value = "",
}: SelectFieldProps = {}) {
  const edit = event<string>("field-edit")
  const form = formControl({ value: () => value })
  void form
  void name

  return (
    <div class={error ? "field field--invalid" : "field"} data-field={field}>
      <label class="field-label" for="control">
        {label}
      </label>
      <select
        class="control"
        id="control"
        value={value}
        onChange={(event) => edit.emit((event.currentTarget as HTMLSelectElement).value)}
      >
        <option value="">Please choose</option>
        <For each={choices}>
          {(choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          )}
        </For>
      </select>
      <p class="field-error">{error}</p>
    </div>
  )
}
