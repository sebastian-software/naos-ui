// Keyed table for Lit 3, ported from js-framework-benchmark
// (frameworks/keyed/lit): a LitElement with a shadow root, the `repeat`
// directive keyed by row id and one delegated click listener on the table.

import { LitElement, html, unsafeCSS } from "lit"
import { repeat } from "lit/directives/repeat.js"

import { buildData } from "../../../shared/data.js"
import css from "../../../shared/table.css?inline"

// No whitespace between the tags of a row (the original strips it at build
// time), so a row has no extra text nodes: the line breaks are inside tags.
// prettier-ignore
const rowTemplate = (item, selected) => html`<tr data-id=${item.id} class=${selected ? "danger" : ""}
  ><td class="col-md-1">${item.id}</td
  ><td class="col-md-4"><a data-action="select">${item.label}</a></td
  ><td class="col-md-1"><a data-action="remove"><span class="remove" aria-hidden="true"></span></a></td
  ><td class="col-md-6"></td
></tr>`

class TableApp extends LitElement {
  static properties = {
    _rows: { state: true },
    _selected: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._rows = []
    this._selected = 0
  }

  render() {
    return html`<div class="container">
      <div class="jumbotron">
        <h1>Lit (keyed)</h1>
        <div class="actions">
          <button type="button" id="run" @click=${this._run}>Create 1,000 rows</button>
          <button type="button" id="runlots" @click=${this._runLots}>Create 10,000 rows</button>
          <button type="button" id="add" @click=${this._add}>Append 1,000 rows</button>
          <button type="button" id="update" @click=${this._update}>Update every 10th row</button>
          <button type="button" id="clear" @click=${this._clear}>Clear</button>
          <button type="button" id="swaprows" @click=${this._swapRows}>Swap Rows</button>
        </div>
      </div>
      <table @click=${this._handleClick}>
        <tbody>
          ${repeat(
            this._rows,
            (item) => item.id,
            (item) => rowTemplate(item, item.id === this._selected),
          )}
        </tbody>
      </table>
    </div>`
  }

  _handleClick(event) {
    const link = event.target.closest("a")
    if (!link) return
    const id = Number(link.closest("tr").dataset.id)
    if (link.dataset.action === "select") this._selected = id
    else this._remove(id)
  }

  _remove(id) {
    const index = this._rows.findIndex((row) => row.id === id)
    this._rows = this._rows.slice(0, index).concat(this._rows.slice(index + 1))
  }

  _run() {
    this._rows = buildData(1000)
    this._selected = 0
  }

  _runLots() {
    this._rows = buildData(10000)
    this._selected = 0
  }

  _add() {
    this._rows = this._rows.concat(buildData(1000))
  }

  _update() {
    // A new array triggers the update; the labels are compared per binding.
    const rows = [...this._rows]
    for (let index = 0; index < rows.length; index += 10) rows[index].label += " !!!"
    this._rows = rows
  }

  _clear() {
    this._rows = []
    this._selected = 0
  }

  _swapRows() {
    if (this._rows.length > 998) {
      const rows = this._rows.slice()
      const row = rows[1]
      rows[1] = rows[998]
      rows[998] = row
      this._rows = rows
    }
  }
}

customElements.define("bench-table-app", TableApp)
