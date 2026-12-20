/** @jsxImportSource @naos-ui/core */
import { For, event } from "@naos-ui/core"

// Type-only fixture for the JSX attribute types (#239), checked by
// `tsc --noEmit -p tsconfig.json`.

// Standard HTML attributes, each on an element that has it.
;<div title="t" lang="en" dir="rtl" inert translate={false} draggable contenteditable="true">
  <a href="#/active" target="_blank" rel="noopener" download="file.txt" hreflang="en">
    link
  </a>
  <img src="a.png" alt="" width={10} height="10" loading="lazy" />
  <table>
    <tbody>
      <tr>
        <td colspan={2} rowspan={1} headers="h">
          cell
        </td>
        <th scope="col" abbr="A">
          head
        </th>
      </tr>
    </tbody>
  </table>
  <form method="post" enctype="multipart/form-data" novalidate>
    <input
      autofocus
      form="f"
      formaction="/go"
      accept="image/*"
      multiple
      list="l"
      minlength={1}
      pattern="[a-z]+"
      size={3}
      enterkeyhint="send"
      autocapitalize="words"
    />
    <textarea rows={3} cols={20} />
    <select>
      <option selected label="One" value="1" />
    </select>
    <button popovertarget="menu" popovertargetaction="toggle" type="submit" />
  </form>
  <details open />
  <time datetime="2026-12-20" />
  <iframe sandbox="allow-scripts" allow="fullscreen" src="/frame" />
  <span exportparts="label" part="chip" spellcheck={false} />
</div>

// Custom elements take any attribute, so primitives work with their props.
;<naos-button label="x" variant="primary" />
;<naos-dialog open={true} />

// SVG elements take the common SVG attributes and anything else.
;<svg viewBox="0 0 10 10" width={10}>
  <path d="M0 0" stroke-width={2} stroke-linecap="round" fill="none" />
  <circle cx={1} cy={1} r={1} />
  <feGaussianBlur stdDeviation={2} />
</svg>

// `currentTarget` and `ref` callbacks are typed as the element they sit on.
;<input
  onInput={(event) => {
    const value: string = event.currentTarget.value
    const data: string | null = event.data
    void value
    void data
  }}
  ref={(element) => {
    const checked: boolean = element.checked
    void checked
  }}
/>
;<button
  onClick={(event) => {
    const button: HTMLButtonElement = event.currentTarget
    const pointer: string = event.pointerType
    void button
    void pointer
  }}
/>
;<svg
  ref={(element) => {
    const box: SVGRect = element.viewBox.baseVal
    void box
  }}
/>

let inputRef: HTMLInputElement | null = null
let anyElementRef: HTMLElement | null = null
;<input ref={inputRef} />
;<input ref={anyElementRef} />
void inputRef
void anyElementRef

// @ts-expect-error `href` belongs to links, not to <div>
;<div href="/nowhere" />

// @ts-expect-error <ol type> only takes its list markers
;<ol type="bogus" />

// @ts-expect-error `checked` is a boolean
;<input checked="yes" />

// Undeclared events, such as custom events bubbling up, keep a plain Event.
;<div onRowSelect={(event) => (event as CustomEvent<number>).detail} />
// @ts-expect-error a plain Event has no `bogus`
;<div onRowSelect={(event) => event.bogus} />

// @ts-expect-error a keyboard handler doesn't fit a click
;<div onClick={(event: KeyboardEvent) => event.key} />

;<input
  onInput={(event) => {
    // @ts-expect-error `currentTarget` is the input, which has no `href`
    void event.currentTarget.href
  }}
/>

// Child components accept `key`, `data-*`, `aria-*` and `on*` listeners
// next to their own props, which keep their types.
type RowProps = {
  label?: string
  onPick?: (event: CustomEvent<number>) => void
}

function Row({ label = "", onPick }: RowProps = {}) {
  const select = event<string>("row-select")
  void onPick
  return <li onClick={() => select.emit(label)}>{label}</li>
}

;<For each={[{ id: 1, label: "a" }]}>
  {(item) => (
    <Row
      key={item.id}
      data-id={item.id}
      aria-label={item.label}
      label={item.label}
      onRowSelect={(event) => void event.detail}
      onPick={(event) => {
        const detail: number = event.detail
        void detail
      }}
      onClick={(event) => {
        const pointer: string = event.pointerType
        const host: HTMLElement = event.currentTarget
        void pointer
        void host
      }}
    />
  )}
</For>

// A prop named `on` is a prop, not a listener.
function Toggle({ on = false }: { on?: boolean } = {}) {
  return <span>{String(on)}</span>
}
;<Toggle on={true} />

// Components without props, and union props, get the extras as well.
function Bare() {
  return <span />
}
;<Bare key={1} data-id="a" onClick={(event) => void event.pointerType} />

type ChoiceProps =
  { kind: "a"; onClick?: (event: CustomEvent<string>) => void } | { kind: "b"; count?: number }
function Choice(props: ChoiceProps) {
  void props
  return <span />
}
;<Choice
  kind="a"
  onClick={(event) => {
    const detail: string = event.detail
    void detail
  }}
/>
;<Choice kind="b" count={1} data-id="b" onClick={(event) => void event.pointerType} />

// Open props still type their listeners.
function Badge({ label = "" }: { label?: string; [key: string]: unknown } = {}) {
  return <span>{label}</span>
}
;<Badge label="x" onClick={(event) => void event.type} onRowSelect={(event) => void event} />

// @ts-expect-error a declared prop keeps its type
;<Row label={1} />

// @ts-expect-error undeclared props are still rejected
;<Row lable="typo" />

// @ts-expect-error a declared listener keeps its event type
;<Row onPick={(event: KeyboardEvent) => event.key} />
