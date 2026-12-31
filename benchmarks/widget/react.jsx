import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import css from "../../sites/docs/home-element/wall-calculator.wc.css?inline"

function WallCalculator({ currency = "€", heading = "How many blocks do you need?", price = 6 }) {
  const [length, setLength] = useState(6)
  const [courses, setCourses] = useState(4)
  const card = useRef(null)
  const blocks = length * courses

  useEffect(() => {
    const element = card.current
    const emit = () =>
      element.dispatchEvent(
        new CustomEvent("blocks-change", { bubbles: true, composed: true, detail: blocks }),
      )
    element.addEventListener("change", emit)
    return () => element.removeEventListener("change", emit)
  }, [blocks])

  return (
    <section part="card" ref={card}>
      <style>{css}</style>
      <h3 part="heading">{heading}</h3>
      <div part="wall" style={{ "--length": length, "--courses": courses }} />
      <label>
        Length: {length} m
        <input
          type="range"
          min="3"
          max="10"
          value={length}
          onChange={(input) => setLength(input.currentTarget.valueAsNumber)}
        />
      </label>
      <label>
        Courses: {courses}
        <input
          type="range"
          min="1"
          max="6"
          value={courses}
          onChange={(input) => setCourses(input.currentTarget.valueAsNumber)}
        />
      </label>
      <output part="total">
        {blocks} blocks, {currency}
        {blocks * price}
      </output>
    </section>
  )
}

for (const host of document.querySelectorAll("[data-wall-calculator]")) {
  const { currency, heading, price } = host.dataset
  createRoot(host).render(
    <WallCalculator currency={currency} heading={heading} price={price && Number(price)} />,
  )
}
