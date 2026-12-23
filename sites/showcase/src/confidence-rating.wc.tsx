import { For, formControl, state, type ComponentOptions } from "@naos-ui/core"
import css from "./confidence-rating.wc.css?inline"

export type ConfidenceRatingProps = {
  disabled?: boolean
  label?: string
  name?: string
  value?: number
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

const STARS = [1, 2, 3, 4, 5]

/** A star rating that submits, resets and locks with the form around it. */
export function ConfidenceRating({
  disabled = false,
  label = "Confidence",
  name = "",
  value = 4,
}: ConfidenceRatingProps = {}) {
  const rating = state(value)
  const form = formControl({
    value: () => String(rating()),
    reset: () => {
      rating.set(value)
    },
    disabled,
  })
  void form
  void name

  return (
    <div class="stars" role="radiogroup" aria-label={label}>
      <For each={STARS}>
        {(star) => (
          <label key={star} class="star" data-active={star <= rating() ? "true" : "false"}>
            <input
              type="radio"
              name="stars"
              aria-label={`${star} of 5`}
              checked={star === rating()}
              disabled={disabled}
              onChange={() => {
                rating.set(star)
              }}
            />
            <span aria-hidden="true">★</span>
          </label>
        )}
      </For>
    </div>
  )
}
