type PrimitiveChild = string | number | boolean | null | undefined

export type JsxChild = JsxElement | PrimitiveChild | readonly JsxChild[]

export type JsxElement = {
  readonly kind: "naos.jsx"
}

export type AttributeValue = string | number | boolean | null | undefined

export type EventHandler<EventType extends Event = Event> = {
  bivarianceHack(event: EventType & { currentTarget: EventTarget }): void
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

export type IntrinsicElementAttributes = {
  [attribute: `aria-${string}`]: AttributeValue
  [attribute: `data-${string}`]: AttributeValue
  [attribute: `on${string}`]: EventHandler | undefined
  action?: string | FormActionLike
  children?: JsxChild
  autocomplete?: string
  autofocus?: boolean
  checked?: boolean
  class?: string
  closedby?: "any" | "closerequest" | "none"
  command?: string
  commandfor?: string
  disabled?: boolean
  for?: string
  "fixed-weeks"?: boolean
  hidden?: boolean
  id?: string
  inputmode?: string
  key?: string | number
  locale?: string
  max?: number | string
  maxlength?: number
  min?: number | string
  name?: string
  popover?: "auto" | "manual" | "hint" | ""
  spellcheck?: boolean | "true" | "false"
  scope?: "row" | "col" | "rowgroup" | "colgroup"
  cx?: number | string
  cy?: number | string
  r?: number | string
  viewBox?: string
  d?: string
  fill?: string
  stroke?: string
  "stroke-width"?: number | string
  "stroke-linecap"?: "butt" | "round" | "square"
  "stroke-linejoin"?: "arcs" | "bevel" | "miter" | "miter-clip" | "round"
  placeholder?: string
  step?: number | string
  onBlur?: EventHandler<FocusEvent>
  onAnimationCancel?: EventHandler<AnimationEvent>
  onAnimationEnd?: EventHandler<AnimationEvent>
  onAnimationIteration?: EventHandler<AnimationEvent>
  onAnimationStart?: EventHandler<AnimationEvent>
  onAuxClick?: EventHandler<PointerEvent>
  onBeforeInput?: EventHandler<InputEvent>
  onClick?: EventHandler<PointerEvent>
  onCompositionEnd?: EventHandler<CompositionEvent>
  onCompositionStart?: EventHandler<CompositionEvent>
  onCompositionUpdate?: EventHandler<CompositionEvent>
  onContextMenu?: EventHandler<PointerEvent>
  onDblClick?: EventHandler<MouseEvent>
  onDragEnd?: EventHandler<DragEvent>
  onDragEnter?: EventHandler<DragEvent>
  onDragLeave?: EventHandler<DragEvent>
  onDragOver?: EventHandler<DragEvent>
  onDragStart?: EventHandler<DragEvent>
  onFocus?: EventHandler<FocusEvent>
  onFocusIn?: EventHandler<FocusEvent>
  onFocusOut?: EventHandler<FocusEvent>
  onGotPointerCapture?: EventHandler<PointerEvent>
  onInput?: EventHandler<InputEvent>
  onKeyDown?: EventHandler<KeyboardEvent>
  onKeyUp?: EventHandler<KeyboardEvent>
  onMouseDown?: EventHandler<MouseEvent>
  onMouseEnter?: EventHandler<MouseEvent>
  onMouseLeave?: EventHandler<MouseEvent>
  onMouseMove?: EventHandler<MouseEvent>
  onMouseOut?: EventHandler<MouseEvent>
  onMouseOver?: EventHandler<MouseEvent>
  onMouseUp?: EventHandler<MouseEvent>
  onLostPointerCapture?: EventHandler<PointerEvent>
  onPointerCancel?: EventHandler<PointerEvent>
  onPointerDown?: EventHandler<PointerEvent>
  onPointerEnter?: EventHandler<PointerEvent>
  onPointerLeave?: EventHandler<PointerEvent>
  onPointerMove?: EventHandler<PointerEvent>
  onPointerOut?: EventHandler<PointerEvent>
  onPointerOver?: EventHandler<PointerEvent>
  onPointerUp?: EventHandler<PointerEvent>
  onTouchCancel?: EventHandler<TouchEvent>
  onTouchEnd?: EventHandler<TouchEvent>
  onTouchMove?: EventHandler<TouchEvent>
  onTouchStart?: EventHandler<TouchEvent>
  onTransitionCancel?: EventHandler<TransitionEvent>
  onTransitionEnd?: EventHandler<TransitionEvent>
  onTransitionRun?: EventHandler<TransitionEvent>
  onTransitionStart?: EventHandler<TransitionEvent>
  part?: string
  required?: boolean
  readonly?: boolean
  ref?: ElementRef
  role?: string
  slot?: string
  style?: string | NaosStyleValue | null
  tabindex?: number
  type?: string
  value?: string | number | readonly string[]
}

/** Intrinsic element and attribute types for Naos TSX. */
export namespace JSX {
  export type Element = JsxElement
  export type ElementChildrenAttribute = {
    children: Record<string, never>
  }
  export type IntrinsicElements = {
    [elementName: string]: IntrinsicElementAttributes
    slot: IntrinsicElementAttributes & {
      name?: string
    }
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
