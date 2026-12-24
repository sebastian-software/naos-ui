import { For, state } from "@naos-ui/core"

type Row = {
  id: string
}

/** List rows with a form that has a field named like a DOM property. */
export function RowFormProbe() {
  const rows = state<Row[]>([{ id: "a" }, { id: "b" }])
  const clicked = state("")

  return (
    <section>
      <div data-form-rows>
        <For each={rows()}>
          {(row) => (
            <form
              key={row.id}
              onClick={() => {
                clicked.set(`form ${row.id}`)
              }}
            >
              <input name="parentNode" />
            </form>
          )}
        </For>
      </div>
      <div data-nested-rows>
        <For each={rows()}>
          {(row) => (
            <div key={row.id}>
              <form>
                <input name="parentNode" />
                <button
                  type="button"
                  onClick={() => {
                    clicked.set(`button ${row.id}`)
                  }}
                >
                  Pick
                </button>
              </form>
            </div>
          )}
        </For>
      </div>
      <output>{clicked()}</output>
    </section>
  )
}
