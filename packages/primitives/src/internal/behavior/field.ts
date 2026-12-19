import { primitiveId } from "../ui-sdk/id.js"

const controlSelector = "input, select, textarea, button"

/** Controls this module disabled or marked invalid, so it only undoes its own writes. */
const disabledByField = new WeakSet<Element>()
const invalidByField = new WeakSet<Element>()
/** Note ids this module last added to each control's `aria-describedby`. */
const describedByField = new WeakMap<Element, ReadonlySet<string>>()

function isFormControl(element: Element) {
  if (element.matches(controlSelector)) return true
  const definition = customElements.get(element.localName) as
    { formAssociated?: boolean } | undefined
  return Boolean(definition?.formAssociated)
}

/** The form controls slotted into a field, including ones nested in a wrapper. */
export function fieldControls(slot: HTMLSlotElement | null): Element[] {
  const controls: Element[] = []
  for (const element of slot?.assignedElements({ flatten: true }) ?? []) {
    if (isFormControl(element)) controls.push(element)
    // Form-associated custom elements count when nested in a wrapper too.
    else controls.push(...Array.from(element.querySelectorAll("*")).filter(isFormControl))
  }
  return controls
}

function slottedIds(slot: HTMLSlotElement | null) {
  return (slot?.assignedElements({ flatten: true }) ?? []).map((element) => {
    if (!element.id) element.id = primitiveId("field-note")
    return element.id
  })
}

/**
 * Links a field's hint and error to its controls with `aria-describedby`,
 * and reflects `invalid` and `disabled` onto them, the way a `<fieldset
 * disabled>` would (#347). Author-set tokens and attributes are kept.
 */
export function syncFieldControls({
  root,
  invalid,
  disabled,
}: {
  root: ShadowRoot
  invalid: boolean
  disabled: boolean
}) {
  const controls = fieldControls(root.querySelector("slot:not([name])"))
  const hintIds = slottedIds(root.querySelector('slot[name="hint"]'))
  const errorIds = slottedIds(root.querySelector('slot[name="error"]'))
  // Only the visible note describes the control: the error while invalid.
  const described = invalid ? errorIds : hintIds
  const notes = new Set([...hintIds, ...errorIds])

  for (const control of controls) {
    // Drop the notes this field added before too: a removed or replaced note
    // must not leave a dangling IDREF behind.
    const previous = describedByField.get(control)
    const tokens = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((token) => token && !notes.has(token) && !previous?.has(token))
    tokens.push(...described)
    describedByField.set(control, new Set(described))
    if (tokens.length) control.setAttribute("aria-describedby", tokens.join(" "))
    else control.removeAttribute("aria-describedby")

    // An author's own `aria-invalid` value stays theirs to clear.
    const authorInvalid = control.getAttribute("aria-invalid")
    if (invalid && !invalidByField.has(control)) {
      if (authorInvalid === null || authorInvalid === "false") {
        control.setAttribute("aria-invalid", "true")
        invalidByField.add(control)
      }
    } else if (!invalid && invalidByField.has(control)) {
      control.setAttribute("aria-invalid", "false")
      invalidByField.delete(control)
    }

    if (disabled && !control.hasAttribute("disabled")) {
      control.setAttribute("disabled", "")
      disabledByField.add(control)
    } else if (!disabled && disabledByField.has(control)) {
      control.removeAttribute("disabled")
      disabledByField.delete(control)
    }
  }
}

const fieldSyncs = new WeakMap<ShadowRoot, VoidFunction>()

/**
 * Syncs the field's controls now and whenever a slot's content changes.
 * `slotchange` bubbles, so one listener covers the control, hint and error.
 */
export function watchFieldSlots(
  root: ShadowRoot,
  settings: () => { invalid: boolean; disabled: boolean },
) {
  if (!fieldSyncs.has(root)) root.addEventListener("slotchange", () => fieldSyncs.get(root)?.())
  const sync = () => syncFieldControls({ root, ...settings() })
  fieldSyncs.set(root, sync)
  sync()
}
