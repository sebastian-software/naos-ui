// dbmon for Lit 3: the data of a tick is one reactive property, lit-html
// compares every expression of the rows.

import { LitElement, html, unsafeCSS } from "lit"

import css from "../../../shared/dbmon.css?inline"
import { databasesAt } from "../../../shared/dbmon-data.js"

// No whitespace between the tags: every gap would be a text node per cell.
// prettier-ignore
const queryTemplate = (query) => html`<td class=${query.className}
  >${query.elapsed}<div class="popover">${query.statement}</div
></td>`

// prettier-ignore
const rowTemplate = (database) => html`<tr
  ><td class="dbname">${database.name}</td
  ><td class="query-count"><span class=${database.countClass}>${database.count}</span></td
  >${database.queries.map(queryTemplate)}</tr
>`

class DbmonApp extends LitElement {
  static properties = {
    _databases: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._databases = []
    this._tick = 0
  }

  render() {
    return html`<div class="dbmon-app">
      <div class="toolbar">
        <button type="button" id="mount" @click=${() => this._show(0)}>Show</button>
        <button type="button" id="tick" @click=${() => this._show(this._tick + 1)}>
          Next tick
        </button>
        <button type="button" id="unmount" @click=${this._hide}>Hide</button>
      </div>
      <table class="dbmon">
        <tbody>
          ${this._databases.map(rowTemplate)}
        </tbody>
      </table>
    </div>`
  }

  _show(tick) {
    this._tick = tick
    this._databases = databasesAt(tick)
  }

  _hide() {
    this._databases = []
  }
}

customElements.define("bench-dbmon-app", DbmonApp)
