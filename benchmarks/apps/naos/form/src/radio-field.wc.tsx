import { For, event, formControl, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form-field.css?inline"

export type RadioFieldProps = {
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

export function RadioField({
  choices = [],
  error = "",
  field = "",
  label = "",
  name = "",
  value = "",
}: RadioFieldProps = {}) {
  const edit = event<string>("field-edit")
  const form = formControl({ value: () => value || null })
  void form
  void name

  return (
    <div class={error ? "field field--invalid" : "field"} data-field={field}>
      <span class="field-label">{label}</span>
      <For each={choices}>
        {(choice) => (
          <label key={choice} class="choice">
            <input
              class="control"
              type="radio"
              name="choice"
              value={choice}
              checked={value === choice}
              onChange={() => edit.emit(choice)}
            />
            {choice}
          </label>
        )}
      </For>
      <p class="field-error">{error}</p>
    </div>
  )
}
