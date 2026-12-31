import { computed, event, state, type ComponentOptions } from "@naos-ui/core"
import css from "./wall-calculator.wc.css?inline"

export const options = { styles: [css] } satisfies ComponentOptions

export type WallCalculatorProps = {
  currency?: string
  heading?: string
  price?: number
}

export function WallCalculator({
  currency = "€",
  heading = "How many blocks do you need?",
  price = 6,
}: WallCalculatorProps = {}) {
  const length = state(6)
  const courses = state(4)
  const blocks = computed(() => length() * courses())
  const changed = event<number>("blocks-change")

  return (
    <section part="card" onChange={() => changed.emit(blocks())}>
      <h3 part="heading">{heading}</h3>
      <div part="wall" style={{ "--length": length(), "--courses": courses() }} />
      <label>
        Length: {length()} m
        <input
          type="range"
          min="3"
          max="10"
          value={length()}
          onInput={(input) => length.set(input.currentTarget.valueAsNumber)}
        />
      </label>
      <label>
        Courses: {courses()}
        <input
          type="range"
          min="1"
          max="6"
          value={courses()}
          onInput={(input) => courses.set(input.currentTarget.valueAsNumber)}
        />
      </label>
      <output part="total">
        {blocks()} blocks, {currency}
        {blocks() * price}
      </output>
    </section>
  )
}
