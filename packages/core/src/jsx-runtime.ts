import type {
  ComponentProps,
  NaosIntrinsicElements,
  OpenElementAttributes,
} from "./jsx-attributes.js"

export type {
  ComponentAttributes,
  ComponentProps,
  DomEventAttributes,
  DomEventHandlers,
  GlobalAttributes,
  HtmlElementAttributeMap,
  HtmlElementAttributes,
  NaosIntrinsicElements,
  OpenElementAttributes,
  SvgAttributes,
} from "./jsx-attributes.js"

type PrimitiveChild = string | number | boolean | null | undefined

export type JsxChild = JsxElement | PrimitiveChild | readonly JsxChild[]

export type JsxElement = {
  readonly kind: "naos.jsx"
}

export type AttributeValue = string | number | boolean | null | undefined

/**
 * Handler of a JSX `on*` attribute. `Target` is the element the handler sits
 * on, which the event's `currentTarget` is while the handler runs.
 */
export type EventHandler<
  EventType extends Event = Event,
  Target extends EventTarget = EventTarget,
> = {
  bivarianceHack(event: EventType & { currentTarget: Target }): void
}["bivarianceHack"]

/**
 * Value of a JSX `ref`: a variable the compiler assigns the element to, or a
 * callback that receives it. A returned cleanup runs only for row refs inside
 * `<For>` and `<Index>`.
 */
export type ElementRef<ElementType extends Element = HTMLElement> =
  | ElementType
  | null
  | undefined
  | ((element: ElementType) => void)
  | ((element: ElementType) => () => void)

/**
 * Structural shape of a Naos form action (`@naos-ui/actions`). Declared
 * structurally so `@naos-ui/core` stays dependency-free.
 */
export type FormActionLike = {
  enhance(form: HTMLFormElement): () => void
}

/**
 * Per-property style object for braced `style` values. Keys are camelCase
 * standard properties or literal `--custom-property` names; nullish and
 * `false` values remove the property.
 */
export type NaosStyleValue = Readonly<Record<string, string | number | null | undefined | false>>

/**
 * Attributes of a tag: global attributes plus the element's own for known
 * HTML elements, common SVG attributes for SVG elements, and any attribute for
 * custom elements and unknown tags.
 */
export type IntrinsicElementAttributes<Tag extends string = string> =
  Tag extends keyof NaosIntrinsicElements ? NaosIntrinsicElements[Tag] : OpenElementAttributes

/** Intrinsic element and attribute types for Naos TSX. */
export namespace JSX {
  export type Element = JsxElement
  export type ElementChildrenAttribute = {
    children: Record<string, never>
  }
  /** Accepted by every element and child component. */
  export type IntrinsicAttributes = {
    key?: string | number
  }
  /** A child component also accepts `data-*`, `aria-*` and `on*` (see {@link ComponentProps}). */
  export type LibraryManagedAttributes<_Component, Props> = ComponentProps<Props>
  export type IntrinsicElements = NaosIntrinsicElements & {
    [elementName: string]: OpenElementAttributes
  }
}

export function jsx(): never {
  return jsxRuntimeError()
}

export function jsxs(): never {
  return jsxRuntimeError()
}

export function jsxDEV(): never {
  return jsxRuntimeError()
}

export function Fragment(): never {
  return jsxRuntimeError()
}

function jsxRuntimeError(): never {
  throw new Error("Naos JSX can only be used in source files transformed by the Naos compiler.")
}
