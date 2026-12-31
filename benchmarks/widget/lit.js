import { html, LitElement, unsafeCSS } from "lit"
import { styleMap } from "lit/directives/style-map.js"
import css from "../../sites/docs/home-element/wall-calculator.wc.css?inline"

class WallCalculator extends LitElement {
  static styles = unsafeCSS(css)
  static properties = {
    courses: { state: true },
    currency: {},
    heading: {},
    length: { state: true },
    price: { type: Number },
  }

  constructor() {
    super()
    this.currency = "€"
    this.heading = "How many blocks do you need?"
    this.price = 6
    this.length = 6
    this.courses = 4
  }

  get blocks() {
    return this.length * this.courses
  }

  #emit() {
    this.dispatchEvent(
      new CustomEvent("blocks-change", { bubbles: true, composed: true, detail: this.blocks }),
    )
  }

  render() {
    return html`
      <section part="card" @change=${this.#emit}>
        <h3 part="heading">${this.heading}</h3>
        <div
          part="wall"
          style=${styleMap({ "--length": this.length, "--courses": this.courses })}
        ></div>
        <label>
          Length: ${this.length} m
          <input
            type="range"
            min="3"
            max="10"
            .value=${String(this.length)}
            @input=${(input) => (this.length = input.currentTarget.valueAsNumber)}
          />
        </label>
        <label>
          Courses: ${this.courses}
          <input
            type="range"
            min="1"
            max="6"
            .value=${String(this.courses)}
            @input=${(input) => (this.courses = input.currentTarget.valueAsNumber)}
          />
        </label>
        <output part="total">
          ${this.blocks} blocks, ${this.currency}${this.blocks * this.price}
        </output>
      </section>
    `
  }
}

customElements.define("acme-wall-calculator", WallCalculator)
