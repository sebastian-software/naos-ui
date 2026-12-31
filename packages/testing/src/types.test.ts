import { describe, expect, it } from "vitest"

import { mount } from "./index.js"
import type { NaosElementProps, NaosMountedComponent, NaosMountOptions } from "./index.js"

// Compile-time checks for mount() and setProps(), run by tsc. The elements
// aren't registered, so probe() is never called. Checks against generated
// declarations live in packages/primitives/src/testing-types.test.ts.
declare class TypedProbeElement extends HTMLElement {
  count: number
  items: string[] | undefined
  format: (value: string) => string
  readonly fixed: string
  get size(): number
  get form(): HTMLFormElement | null
  get value(): string
  set value(value: string)
}

// Every HTMLElement fits these two structurally. Their props still count.
declare class TitleOnlyElement extends HTMLElement {
  title: string
}
declare class OptionalOnlyElement extends HTMLElement {
  count?: number
}

// Declares DOM properties again, as a component with props of these names does.
declare class OverridingElement extends HTMLElement {
  dir: "ltr" | "rtl"
  offsetWidth: number
  prefix: string
}

declare global {
  interface HTMLElementTagNameMap {
    "typed-probe": TypedProbeElement
    "title-only-probe": TitleOnlyElement
    "optional-only-probe": OptionalOnlyElement
    "overriding-probe": OverridingElement
  }
}

declare const element: TypedProbeElement
declare const optionalOnlyElement: OptionalOnlyElement
declare const overridingElement: OverridingElement
declare const untypedElement: HTMLElement
declare const tagName: string
declare const bag: Record<string, unknown>

async function probe() {
  // A tag from HTMLElementTagNameMap and an element take the same properties.
  const component = await mount("typed-probe", {
    props: { count: 1, format: (value) => value.trim(), items: ["a"], value: "x" },
  })
  await mount(element, { props: { count: 1, format: (value) => value.trim() } })
  await component.setProps({ count: 2, format: (value) => value.trim(), value: "y" })

  // @ts-expect-error misspelled prop, by tag
  await mount("typed-probe", { props: { cuont: 1 } })
  // @ts-expect-error misspelled prop, by element
  await mount(element, { props: { cuont: 1 } })
  // @ts-expect-error misspelled prop
  await component.setProps({ cuont: 1 })
  // @ts-expect-error wrong value, by tag
  await mount("typed-probe", { props: { count: "1" } })
  // @ts-expect-error wrong value, by element
  await mount(element, { props: { count: "1" } })
  // @ts-expect-error wrong value
  await component.setProps({ count: "1" })
  // @ts-expect-error wrong value inside a rich prop
  await component.setProps({ items: [1] })

  // Assigning these throws.
  // @ts-expect-error readonly property
  await component.setProps({ fixed: "x" })
  // @ts-expect-error getter without a setter
  await component.setProps({ size: 1 })
  // @ts-expect-error getter of a form-associated element
  await component.setProps({ form: null })
  // @ts-expect-error readonly DOM property
  await component.setProps({ isConnected: true })

  // DOM properties, including setters that take more than their getter returns.
  await component.setProps({ hidden: true, id: "a", onclick: null, title: "t" })
  await component.setProps({ classList: "a b", part: "x", style: "color: red", textContent: null })

  await mount("iframe", { props: { sandbox: "allow-scripts" } })
  await (await mount("output")).setProps({ htmlFor: "a b" })
  await mount("a", { props: { relList: "noopener" } })
  await mount("link", { props: { blocking: "render", sizes: "any" } })

  // `undefined` restores a default; loosely typed bags stay assignable.
  await component.setProps({ count: undefined })
  await component.setProps(bag)
  await mount("typed-probe", { props: { count: 1, ...bag } })
  const options: NaosMountOptions = { props: { anything: 1 } }
  await mount("typed-probe", options)
  const partial: Partial<TypedProbeElement> = {}
  await mount("typed-probe", { props: partial })

  // A declared tag is checked even when it adds no property name to HTMLElement.
  const titleOnly = await mount("title-only-probe", { props: { title: "a" } })
  await titleOnly.setProps({ title: "b" })
  // @ts-expect-error wrong value
  await mount("title-only-probe", { props: { title: 1 } })
  // @ts-expect-error misspelled prop
  await mount("title-only-probe", { props: { titel: "a" } })
  // @ts-expect-error wrong value
  await titleOnly.setProps({ title: 1 })
  // @ts-expect-error misspelled prop
  await titleOnly.setProps({ titel: "a" })
  // @ts-expect-error a native element has no such property
  await mount("section", { props: { anything: 1 } })

  // So is an element whose own properties are all optional.
  const optionalOnly = await mount(optionalOnlyElement, { props: { count: 1 } })
  await optionalOnly.setProps({ count: 2 })
  // @ts-expect-error misspelled prop, by tag
  await mount("optional-only-probe", { props: { cuont: 1 } })
  // @ts-expect-error misspelled prop, by element
  await mount(optionalOnlyElement, { props: { cuont: 1 } })
  // @ts-expect-error wrong value, by element
  await mount(optionalOnlyElement, { props: { count: "1" } })
  // @ts-expect-error misspelled prop
  await optionalOnly.setProps({ cuont: 1 })

  // A redeclared DOM property counts as the element declares it.
  const overriding = await mount("overriding-probe", { props: { offsetWidth: 1, prefix: "$" } })
  await overriding.setProps({ dir: "rtl", offsetWidth: 2 })
  await mount(overridingElement, { props: { offsetWidth: 1, prefix: "$" } })
  // @ts-expect-error narrower than HTMLElement's string
  await overriding.setProps({ dir: "auto" })
  // @ts-expect-error still readonly
  await overriding.setProps({ offsetHeight: 1 })

  // Without a declaration, any prop goes.
  const untyped = await mount("no-declaration", { props: { anything: 1 } })
  await untyped.setProps({ anything: 2 })
  await (await mount(tagName, { props: { anything: 1 } })).setProps({ anything: 2 })
  await (await mount(untypedElement, { props: { anything: 1 } })).setProps({ anything: 2 })

  // A typed handle fits everywhere an untyped one is expected.
  const handles: NaosMountedComponent[] = [component, untyped]
  let current: Awaited<ReturnType<typeof mount>> = component
  current = untyped

  // Generic helpers keep the element type and can pass its props along.
  const typedElement: TypedProbeElement = (await mountWith(element, { count: 1 })).element
  // @ts-expect-error misspelled prop through a generic helper
  await mountWith(element, { cuont: 1 })
  // @ts-expect-error the returned handle knows its element again
  await (await mountWithId(element)).setProps({ cuont: 1 })
  // @ts-expect-error the returned handle knows its element again
  await (await mountTagWithId("typed-probe")).setProps({ cuont: 1 })

  return [handles, current, typedElement]
}

async function mountWith<Host extends HTMLElement>(host: Host, props: NaosElementProps<Host>) {
  const component = await mount(host, { props })
  await component.setProps(props)
  return component
}

// Inside a generic helper the element type is still open, so any prop goes.
async function mountWithId<Host extends HTMLElement>(host: Host) {
  const component = await mount(host, { props: { id: "fixture" } })
  await component.setProps({ id: "changed" })
  return component
}

async function mountTagWithId<TagName extends keyof HTMLElementTagNameMap>(tag: TagName) {
  const component = await mount(tag, { props: { id: "fixture" } })
  await component.setProps({ id: "changed" })
  return component
}

describe("mount() and setProps() types", () => {
  it("type-checks the calls in probe()", () => {
    expect(typeof probe).toBe("function")
  })
})
