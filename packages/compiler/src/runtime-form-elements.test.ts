// @vitest-environment happy-dom
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

// What the runtime adds to a component class that uses `formControl()`. The
// specs are written the way the compiler emits them.

type Runtime = typeof import("@naos-ui/runtime/internal")
type Spec = import("@naos-ui/runtime/internal").KernelSpec
type FieldElement = HTMLElement & {
  value: unknown
  defaultValue: unknown
  checked: unknown
  label: string
  validity: unknown
  validationMessage: string
  checkValidity(): boolean
  setCustomValidity(message: string): void
  formResetCallback(): void
  formStateRestoreCallback(state: unknown, mode: string): void
  formDisabledCallback(disabled: boolean): void
}
type Handle = { internals: Internals; isValueDirty?(): boolean; sync(): void }

class Internals {
  form = null
  labels = []
  validationMessage = ""
  willValidate = true
  validity: Record<string, boolean> = {}
  setFormValue = vi.fn()
  setValidity(flags: Record<string, boolean>, message = "") {
    this.validity = flags
    this.validationMessage = message
  }
  checkValidity() {
    return !Object.values(this.validity).some(Boolean)
  }
  reportValidity() {
    return this.checkValidity()
  }
}

let runtime: Runtime
let tags = 0

beforeAll(async () => {
  const entry = resolve(dirname(fileURLToPath(import.meta.url)), "../../runtime/src/internal.ts")
  runtime = (await import(/* @vite-ignore */ pathToFileURL(entry).href)) as Runtime
})

beforeEach(() => {
  document.body.replaceChildren()
  HTMLElement.prototype.attachInternals = function () {
    return new Internals() as unknown as ElementInternals
  }
})

const handleOf = (element: Element) =>
  (element as unknown as Record<symbol, Handle>)[Symbol.for("naos.formControl")]!

function define(spec: Spec, model?: "checkedModel" | "valueModel", props = false) {
  const { createFormKernel, defineForm, defineFormModel, defineProps } = runtime
  const { elementBase, propsSpec, setupLifecycle, stringProp } = runtime
  const componentSpec = {
    ...(props ? propsSpec({ defaults: { label: "none" } }, [stringProp]) : {}),
    bitmask: true,
    mount() {},
    ...spec,
  } as Spec
  class Field extends elementBase() {
    static kernelSpec = model
      ? defineFormModel(this, componentSpec, runtime[model])
      : defineForm(this, componentSpec)
    constructor() {
      super()
      createFormKernel(this, Field.kernelSpec)
    }
  }
  setupLifecycle(Field)
  if (props) defineProps(Field, componentSpec)
  const tag = `x-form-field-${(tags += 1)}`
  return { Field, register: () => customElements.define(tag, Field), tag }
}

function create(tag: string) {
  const element = document.createElement(tag) as FieldElement
  return { element, internals: handleOf(element).internals }
}

describe("defineForm", () => {
  it("adds the native members to the class itself, not through a base class", () => {
    const { Field, register, tag } = define({ formValue() {} })
    expect(Object.getPrototypeOf(Field)).toBe(HTMLElement)
    expect((Field as { formAssociated?: boolean }).formAssociated).toBe(true)
    for (const name of ["form", "validity", "checkValidity", "formResetCallback"]) {
      expect(Object.getOwnPropertyDescriptor(Field.prototype, name)).toMatchObject({
        configurable: true,
        enumerable: false,
      })
    }
    register()
    const { element, internals } = create(tag)
    internals.setValidity({ valueMissing: true }, "Required")
    expect(element.validity).toBe(internals.validity)
    expect(element.validationMessage).toBe("Required")
    expect(element.checkValidity()).toBe(false)
  })

  it("calls the component's callbacks with the element as `this`", () => {
    const calls: string[] = []
    const seen = new Set<unknown>()
    const note = (name: string, self: unknown) => {
      calls.push(name)
      seen.add(self)
    }
    const { register, tag } = define({
      formValue() {
        note("value", this)
      },
      validate() {
        note("validate", this)
      },
      afterValidate() {
        note("after", this)
      },
      reset() {
        return () => note("reset", this)
      },
      restore() {
        return (state, mode) => note(`restore ${String(state)} ${String(mode)}`, this)
      },
      formDisabled(disabled) {
        note(`disabled ${disabled}`, this)
      },
    } as Spec)
    register()
    const { element } = create(tag)
    document.body.append(element)
    const pass = ["value", "validate", "after"]
    const taken = () => calls.splice(0)
    expect(taken()).toEqual(pass)
    element.formResetCallback()
    expect(taken()).toEqual(["reset", ...pass])
    element.formStateRestoreCallback("saved", "restore")
    expect(taken()).toEqual(["restore saved restore", ...pass])
    element.formDisabledCallback(true)
    expect(taken()).toEqual(["disabled true", ...pass])
    handleOf(element).sync()
    expect(taken()).toEqual(pass)
    expect([...seen]).toEqual([element])
  })

  it("resets to the initial state without an authored callback", () => {
    const initState = vi.fn()
    const { register, tag } = define({ formValue() {}, initState })
    register()
    const { element } = create(tag)
    document.body.append(element)
    element.formResetCallback()
    expect(initState).toHaveBeenCalledTimes(2)
    expect("formStateRestoreCallback" in element).toBe(false)
  })

  it("keeps a custom message until it is cleared", () => {
    const { register, tag } = define({
      formValue() {},
      validate: (internals: ElementInternals) => internals.setValidity({}),
    })
    register()
    const { element, internals } = create(tag)
    element.setCustomValidity("Taken")
    expect(internals.validity).toEqual({ customError: true })
    handleOf(element).sync()
    expect(internals.validationMessage).toBe("Taken")
    element.setCustomValidity("")
    expect(internals.validity).toEqual({})
  })

  it("respects a message that the validator changes", () => {
    let clear = false
    const { register, tag } = define({
      formValue() {},
      validate(internals) {
        if (clear) {
          clear = false
          ;(this as unknown as FieldElement).setCustomValidity("")
        }
        internals.setValidity({})
      },
    } as Spec)
    register()
    const { element } = create(tag)
    clear = true
    element.setCustomValidity("Taken")
    expect([element.checkValidity(), element.validationMessage]).toEqual([true, ""])
  })

  it("keeps the component's handle when a subclass redefines the public one", () => {
    const { Field } = define({ formValue() {} })
    const publicKey: unique symbol = Symbol.for("naos.formControl")
    class Sub extends Field {
      [publicKey] = undefined
    }
    customElements.define("x-form-shadowed", Sub)
    const element = document.createElement("x-form-shadowed")
    expect(handleOf(element)).toBeUndefined()
    expect(runtime.formHandle(element)!.internals).toBeInstanceOf(Internals)

    class Assigned extends Field {
      constructor() {
        super()
        const self = this as unknown as Record<symbol, unknown>
        self[publicKey] = { ...handleOf(this), custom: true }
      }
    }
    customElements.define("x-form-assigned", Assigned)
    const assigned = document.createElement("x-form-assigned")
    expect(handleOf(assigned)).toMatchObject({ custom: true, formAssociated: true })
    expect(runtime.formHandle(assigned)).not.toHaveProperty("custom")
  })

  it("has no handle until the internals exist and then replaces an early one", () => {
    const seen: unknown[] = []
    const { Field } = define({
      formValue() {},
      validate() {
        seen.push(runtime.formHandle(this as unknown as HTMLElement))
      },
    } as Spec)
    class Sub extends Field {
      override attachInternals() {
        const self = this as unknown as FieldElement
        // Validates while the internals are not known to the runtime yet.
        self.setCustomValidity("")
        Object.assign(self, { [Symbol.for("naos.formControl")]: "early" })
        return super.attachInternals()
      }
    }
    customElements.define("x-form-early-handle", Sub)
    const { element } = create("x-form-early-handle")
    expect(seen).toEqual([undefined])
    expect(handleOf(element).internals).toBeInstanceOf(Internals)
    expect(runtime.formHandle(element)).toBe(handleOf(element))
  })
})

describe("createKernel", () => {
  it("passes `delegatesFocus` only when the component sets it", () => {
    const seen: ShadowRootInit[] = []
    for (const delegatesFocus of [undefined, true]) {
      const { register, tag, Field } = define({ delegatesFocus, formValue() {} } as Spec)
      Field.prototype.attachShadow = function (init) {
        seen.push(init)
        return HTMLElement.prototype.attachShadow.call(this, init)
      }
      register()
      create(tag)
    }
    // A subclass may add its own default in front of these.
    expect(seen).toEqual([{ mode: "open" }, { delegatesFocus: true, mode: "open" }])
  })
})

describe("defineFormModel", () => {
  const model = (name: string): Spec => ({
    formValue(internals) {
      internals.setFormValue(String((this as unknown as Record<string, unknown>)[name]))
    },
  })

  it("lets an assigned value win over the attribute until a reset", () => {
    const { register, tag } = define(model("value"), "valueModel")
    register()
    const { element, internals } = create(tag)
    element.setAttribute("value", "a")
    expect(element.value).toBe("a")
    expect(handleOf(element).isValueDirty!()).toBe(false)
    element.value = "b"
    element.setAttribute("value", "c")
    expect([element.value, element.defaultValue]).toEqual(["b", "c"])
    expect(handleOf(element).isValueDirty!()).toBe(true)
    // Before the first connect, too.
    element.formResetCallback()
    expect(element.value).toBe("c")
    expect(internals.setFormValue).toHaveBeenLastCalledWith("c")
  })

  it("answers a subclass that asks while the shadow root is attached", () => {
    const { Field } = define(model("value"), "valueModel")
    const seen: unknown[] = []
    class Sub extends Field {
      override attachShadow(init: ShadowRootInit) {
        const self = this as unknown as FieldElement
        self.setCustomValidity("Early")
        seen.push(self.value, self.checkValidity(), self.validationMessage)
        return super.attachShadow(init)
      }
    }
    customElements.define("x-form-sub", Sub)
    const { element } = create("x-form-sub")
    expect(seen).toEqual(["", false, "Early"])
    expect(element.validationMessage).toBe("Early")
  })

  it("answers a subclass that asks while the internals are attached", () => {
    for (const [name, tag] of [
      ["value", "x-form-early-value"],
      ["checked", "x-form-early-checked"],
    ] as const) {
      const { Field } = define(model(name), `${name}Model`)
      const seen: unknown[] = []
      class Sub extends Field {
        override attachInternals() {
          const self = this as unknown as FieldElement
          const internals = super.attachInternals()
          seen.push(self[name], handleOf(self))
          self[name] = name === "value" ? "early" : true
          seen.push(self[name])
          return internals
        }
      }
      customElements.define(tag, Sub)
      const { element, internals } = create(tag)
      expect(seen).toEqual(name === "value" ? ["", undefined, "early"] : [false, undefined, true])
      // The handle is complete once the element exists.
      expect(handleOf(element).internals).toBe(internals)
      expect(handleOf(element).isValueDirty!()).toBe(true)
    }
  })

  it("coerces a checked value and reads the attribute as a flag", () => {
    const { register, tag } = define(model("checked"), "checkedModel")
    register()
    const { element } = create(tag)
    element.setAttribute("checked", "")
    expect(element.checked).toBe(true)
    element.checked = 0
    expect(element.checked).toBe(false)
    expect(element.hasAttribute("checked")).toBe(true)
  })

  it("takes over what was written before the upgrade", () => {
    const { register, tag } = define(model("value"), "valueModel")
    const element = document.createElement(tag) as FieldElement
    element.defaultValue = "initial"
    element.value = 7
    document.body.append(element)
    register()
    customElements.upgrade(element)
    const upgraded = document.body.firstElementChild as FieldElement
    expect([upgraded.value, upgraded.defaultValue]).toEqual(["7", "initial"])
    expect(Object.hasOwn(upgraded, "value")).toBe(false)
  })

  it("observes its own attribute next to those of the props", () => {
    const { Field, register, tag } = define(model("value"), "valueModel", true)
    expect((Field as { observedAttributes?: string[] }).observedAttributes).toEqual([
      "label",
      "value",
    ])
    register()
    const { element } = create(tag)
    element.setAttribute("label", "Name")
    element.setAttribute("value", "a")
    expect([element.label, element.value]).toEqual(["Name", "a"])
  })
})
