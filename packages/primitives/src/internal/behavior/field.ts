import { primitiveId } from "../ui-sdk/id.js"

const controlSelector = "input, select, textarea, button"

/** Controls this module disabled or marked invalid, so it only undoes its own writes. */
const disabledByField = new WeakSet<Element>()
const invalidByField = new WeakSet<Element>()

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
    else controls.push(...Array.from(element.querySelectorAll(controlSelector)))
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
    const tokens = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((token) => token && !notes.has(token))
    tokens.push(...described)
    if (tokens.length) control.setAttribute("aria-describedby", tokens.join(" "))
    else control.removeAttribute("aria-describedby")

    if (invalid) {
      control.setAttribute("aria-invalid", "true")
      invalidByField.add(control)
    } else if (invalidByField.has(control)) {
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
