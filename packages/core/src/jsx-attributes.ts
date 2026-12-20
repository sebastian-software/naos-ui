import type {
  AttributeValue,
  ElementRef,
  EventHandler,
  FormActionLike,
  JsxChild,
  NaosStyleValue,
} from "./jsx-runtime.js"

// JSX attribute types for Naos TSX. Every element accepts the global
// attributes; known HTML elements add their own attributes, SVG elements a
// broad presentation attribute set. Custom elements and unknown tags accept
// any attribute, since their attributes aren't known here.

type Booleanish = boolean | "true" | "false"
type Numberish = number | string
type CrossOrigin = "anonymous" | "use-credentials" | ""
type ReferrerPolicy =
  | ""
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url"
type FetchPriority = "high" | "low" | "auto"
type Loading = "eager" | "lazy"
type FormMethod = "get" | "post" | "dialog"
type FormEnctype = "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
type Target = "_self" | "_blank" | "_parent" | "_top" | (string & {})
type PopoverTargetAction = "hide" | "show" | "toggle"

/**
 * DOM event handler attributes. For a known DOM event, `currentTarget` is the
 * element the handler sits on. Other names, such as custom events bubbling up
 * from children, get a plain `Event`, so `event as CustomEvent<Detail>` works.
 */
export type DomEventAttributes<Target extends EventTarget = EventTarget> =
  DomEventHandlers<Target> & {
    [attribute: `on${string}`]: EventHandler | undefined
  }

/** A `command` event (`CommandEvent`, declared here for older DOM typings). */
export type NaosCommandEvent = Event & {
  readonly command: string
  readonly source: Element | null
}

/** The DOM event handlers {@link DomEventAttributes} declares by name. */
export type DomEventHandlers<Target extends EventTarget = EventTarget> = {
  onAbort?: EventHandler<Event, Target>
  onAnimationCancel?: EventHandler<AnimationEvent, Target>
  onAnimationEnd?: EventHandler<AnimationEvent, Target>
  onAnimationIteration?: EventHandler<AnimationEvent, Target>
  onAnimationStart?: EventHandler<AnimationEvent, Target>
  onAuxClick?: EventHandler<PointerEvent, Target>
  onBeforeInput?: EventHandler<InputEvent, Target>
  onBeforeToggle?: EventHandler<ToggleEvent, Target>
  onBlur?: EventHandler<FocusEvent, Target>
  onCancel?: EventHandler<Event, Target>
  onChange?: EventHandler<Event, Target>
  onClick?: EventHandler<PointerEvent, Target>
  onClose?: EventHandler<Event, Target>
  onCommand?: EventHandler<NaosCommandEvent, Target>
  onCompositionEnd?: EventHandler<CompositionEvent, Target>
  onCompositionStart?: EventHandler<CompositionEvent, Target>
  onCompositionUpdate?: EventHandler<CompositionEvent, Target>
  onContextMenu?: EventHandler<PointerEvent, Target>
  onCopy?: EventHandler<ClipboardEvent, Target>
  onCut?: EventHandler<ClipboardEvent, Target>
  onDblClick?: EventHandler<MouseEvent, Target>
  onDrag?: EventHandler<DragEvent, Target>
  onDragEnd?: EventHandler<DragEvent, Target>
  onDragEnter?: EventHandler<DragEvent, Target>
  onDragLeave?: EventHandler<DragEvent, Target>
  onDragOver?: EventHandler<DragEvent, Target>
  onDragStart?: EventHandler<DragEvent, Target>
  onDrop?: EventHandler<DragEvent, Target>
  onError?: EventHandler<Event, Target>
  onFocus?: EventHandler<FocusEvent, Target>
  onFocusIn?: EventHandler<FocusEvent, Target>
  onFocusOut?: EventHandler<FocusEvent, Target>
  onGotPointerCapture?: EventHandler<PointerEvent, Target>
  onInput?: EventHandler<InputEvent, Target>
  onInvalid?: EventHandler<Event, Target>
  onKeyDown?: EventHandler<KeyboardEvent, Target>
  onKeyUp?: EventHandler<KeyboardEvent, Target>
  onLoad?: EventHandler<Event, Target>
  onLostPointerCapture?: EventHandler<PointerEvent, Target>
  onMouseDown?: EventHandler<MouseEvent, Target>
  onMouseEnter?: EventHandler<MouseEvent, Target>
  onMouseLeave?: EventHandler<MouseEvent, Target>
  onMouseMove?: EventHandler<MouseEvent, Target>
  onMouseOut?: EventHandler<MouseEvent, Target>
  onMouseOver?: EventHandler<MouseEvent, Target>
  onMouseUp?: EventHandler<MouseEvent, Target>
  onPaste?: EventHandler<ClipboardEvent, Target>
  onPointerCancel?: EventHandler<PointerEvent, Target>
  onPointerDown?: EventHandler<PointerEvent, Target>
  onPointerEnter?: EventHandler<PointerEvent, Target>
  onPointerLeave?: EventHandler<PointerEvent, Target>
  onPointerMove?: EventHandler<PointerEvent, Target>
  onPointerOut?: EventHandler<PointerEvent, Target>
  onPointerOver?: EventHandler<PointerEvent, Target>
  onPointerUp?: EventHandler<PointerEvent, Target>
  onReset?: EventHandler<Event, Target>
  onScroll?: EventHandler<Event, Target>
  onScrollEnd?: EventHandler<Event, Target>
  onSelect?: EventHandler<Event, Target>
  onSubmit?: EventHandler<SubmitEvent, Target>
  onToggle?: EventHandler<ToggleEvent, Target>
  onTouchCancel?: EventHandler<TouchEvent, Target>
  onTouchEnd?: EventHandler<TouchEvent, Target>
  onTouchMove?: EventHandler<TouchEvent, Target>
  onTouchStart?: EventHandler<TouchEvent, Target>
  onTransitionCancel?: EventHandler<TransitionEvent, Target>
  onTransitionEnd?: EventHandler<TransitionEvent, Target>
  onTransitionRun?: EventHandler<TransitionEvent, Target>
  onTransitionStart?: EventHandler<TransitionEvent, Target>
  onWheel?: EventHandler<WheelEvent, Target>
}

/** Attributes every element accepts. `Target` types `ref` and `currentTarget`. */
export type GlobalAttributes<Target extends Element = Element> = DomEventAttributes<Target> & {
  [attribute: `aria-${string}`]: AttributeValue
  [attribute: `data-${string}`]: AttributeValue
  accesskey?: string
  autocapitalize?: "off" | "none" | "on" | "sentences" | "words" | "characters"
  autocorrect?: boolean | "on" | "off"
  autofocus?: boolean
  children?: JsxChild
  class?: string
  contenteditable?: Booleanish | "plaintext-only" | ""
  dir?: "ltr" | "rtl" | "auto"
  draggable?: Booleanish
  enterkeyhint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send"
  exportparts?: string
  hidden?: boolean | "until-found" | ""
  id?: string
  inert?: boolean
  inputmode?: string
  is?: string
  itemid?: string
  itemprop?: string
  itemref?: string
  itemscope?: boolean
  itemtype?: string
  key?: string | number
  lang?: string
  nonce?: string
  part?: string
  popover?: "auto" | "manual" | "hint" | ""
  /** A variable the compiler assigns the element to, or a callback that receives it. */
  ref?: ElementRef<Target> | Element
  role?: string
  slot?: string
  spellcheck?: Booleanish
  style?: string | NaosStyleValue | null
  tabindex?: Numberish
  title?: string
  translate?: boolean | "yes" | "no"
  writingsuggestions?: Booleanish
}

type FormControlAttributes = {
  autocomplete?: string
  disabled?: boolean
  form?: string
  name?: string
  required?: boolean
}

type FormSubmitterAttributes = {
  formaction?: string
  formenctype?: FormEnctype
  formmethod?: FormMethod
  formnovalidate?: boolean
  formtarget?: Target
  popovertarget?: string
  popovertargetaction?: PopoverTargetAction
}

type HyperlinkAttributes = {
  download?: string | boolean
  href?: string
  hreflang?: string
  ping?: string
  referrerpolicy?: ReferrerPolicy
  rel?: string
  target?: Target
  type?: string
}

type MediaAttributes = {
  autoplay?: boolean
  controls?: boolean
  controlslist?: string
  crossorigin?: CrossOrigin
  disableremoteplayback?: boolean
  loop?: boolean
  muted?: boolean
  preload?: "none" | "metadata" | "auto" | ""
  src?: string
}

type SizeAttributes = {
  height?: Numberish
  width?: Numberish
}

type TableCellAttributes = {
  colspan?: Numberish
  headers?: string
  rowspan?: Numberish
}

/** Attributes of known HTML elements, beyond the global ones. */
export type HtmlElementAttributeMap = {
  a: HyperlinkAttributes
  area: HyperlinkAttributes & { alt?: string; coords?: string; shape?: string }
  audio: MediaAttributes
  base: { href?: string; target?: Target }
  blockquote: { cite?: string }
  button: FormControlAttributes &
    FormSubmitterAttributes & {
      command?: string
      commandfor?: string
      // Open-ended, since attribute helpers spread their `type` as a string.
      type?: "button" | "submit" | "reset" | (string & {})
      value?: Numberish
    }
  canvas: SizeAttributes
  col: { span?: Numberish }
  colgroup: { span?: Numberish }
  data: { value?: Numberish }
  del: { cite?: string; datetime?: string }
  details: { name?: string; open?: boolean }
  dialog: { closedby?: "any" | "closerequest" | "none"; open?: boolean }
  embed: SizeAttributes & { src?: string; type?: string }
  fieldset: { disabled?: boolean; form?: string; name?: string }
  form: {
    "accept-charset"?: string
    action?: string | FormActionLike
    autocomplete?: "on" | "off"
    enctype?: FormEnctype
    method?: FormMethod
    name?: string
    novalidate?: boolean
    rel?: string
    target?: Target
  }
  iframe: SizeAttributes & {
    allow?: string
    allowfullscreen?: boolean
    loading?: Loading
    name?: string
    referrerpolicy?: ReferrerPolicy
    sandbox?: string
    src?: string
    srcdoc?: string
  }
  img: SizeAttributes & {
    alt?: string
    crossorigin?: CrossOrigin
    decoding?: "sync" | "async" | "auto"
    fetchpriority?: FetchPriority
    ismap?: boolean
    loading?: Loading
    referrerpolicy?: ReferrerPolicy
    sizes?: string
    src?: string
    srcset?: string
    usemap?: string
  }
  input: FormControlAttributes &
    FormSubmitterAttributes &
    SizeAttributes & {
      accept?: string
      alt?: string
      capture?: "user" | "environment" | boolean
      checked?: boolean
      dirname?: string
      list?: string
      max?: Numberish
      maxlength?: Numberish
      min?: Numberish
      minlength?: Numberish
      multiple?: boolean
      pattern?: string
      placeholder?: string
      readonly?: boolean
      size?: Numberish
      src?: string
      step?: Numberish
      type?: string
      value?: string | number | readonly string[]
    }
  ins: { cite?: string; datetime?: string }
  label: { for?: string }
  li: { value?: Numberish }
  link: SizeAttributes & {
    as?: string
    blocking?: string
    crossorigin?: CrossOrigin
    disabled?: boolean
    fetchpriority?: FetchPriority
    href?: string
    hreflang?: string
    imagesizes?: string
    imagesrcset?: string
    integrity?: string
    media?: string
    referrerpolicy?: ReferrerPolicy
    rel?: string
    sizes?: string
    type?: string
  }
  map: { name?: string }
  meta: {
    charset?: string
    content?: string
    "http-equiv"?: string
    media?: string
    name?: string
  }
  meter: {
    high?: Numberish
    low?: Numberish
    max?: Numberish
    min?: Numberish
    optimum?: Numberish
    value?: Numberish
  }
  object: SizeAttributes & { data?: string; form?: string; name?: string; type?: string }
  ol: { reversed?: boolean; start?: Numberish; type?: "1" | "a" | "A" | "i" | "I" }
  optgroup: { disabled?: boolean; label?: string }
  option: { disabled?: boolean; label?: string; selected?: boolean; value?: Numberish }
  output: { for?: string; form?: string; name?: string }
  progress: { max?: Numberish; value?: Numberish }
  q: { cite?: string }
  script: {
    async?: boolean
    blocking?: string
    crossorigin?: CrossOrigin
    defer?: boolean
    fetchpriority?: FetchPriority
    integrity?: string
    nomodule?: boolean
    referrerpolicy?: ReferrerPolicy
    src?: string
    type?: string
  }
  select: FormControlAttributes & {
    multiple?: boolean
    size?: Numberish
    value?: string | number | readonly string[]
  }
  slot: { name?: string }
  source: SizeAttributes & {
    media?: string
    sizes?: string
    src?: string
    srcset?: string
    type?: string
  }
  style: { blocking?: string; media?: string }
  td: TableCellAttributes
  template: {
    shadowrootclonable?: boolean
    shadowrootdelegatesfocus?: boolean
    shadowrootmode?: "open" | "closed"
    shadowrootserializable?: boolean
  }
  textarea: FormControlAttributes & {
    cols?: Numberish
    dirname?: string
    maxlength?: Numberish
    minlength?: Numberish
    placeholder?: string
    readonly?: boolean
    rows?: Numberish
    value?: Numberish
    wrap?: "hard" | "soft" | "off"
  }
  th: TableCellAttributes & { abbr?: string; scope?: "row" | "col" | "rowgroup" | "colgroup" }
  time: { datetime?: string }
  track: {
    default?: boolean
    kind?: "subtitles" | "captions" | "descriptions" | "chapters" | "metadata"
    label?: string
    src?: string
    srclang?: string
  }
  video: MediaAttributes &
    SizeAttributes & {
      disablepictureinpicture?: boolean
      playsinline?: boolean
      poster?: string
    }
}

/**
 * Common SVG attributes. SVG has far more (filter primitives, animation), so
 * SVG elements also accept any other attribute.
 */
export type SvgAttributes<Target extends Element = SVGElement> = GlobalAttributes<Target> & {
  [attribute: string]: unknown
  "clip-path"?: string
  "clip-rule"?: "nonzero" | "evenodd" | "inherit"
  color?: string
  cx?: Numberish
  cy?: Numberish
  d?: string
  dx?: Numberish
  dy?: Numberish
  fill?: string
  "fill-opacity"?: Numberish
  "fill-rule"?: "nonzero" | "evenodd" | "inherit"
  filter?: string
  focusable?: Booleanish | "auto"
  "font-family"?: string
  "font-size"?: Numberish
  "font-weight"?: Numberish
  fr?: Numberish
  fx?: Numberish
  fy?: Numberish
  gradientTransform?: string
  gradientUnits?: "userSpaceOnUse" | "objectBoundingBox"
  height?: Numberish
  href?: string
  "marker-end"?: string
  "marker-mid"?: string
  "marker-start"?: string
  mask?: string
  offset?: Numberish
  opacity?: Numberish
  pathLength?: Numberish
  points?: string
  preserveAspectRatio?: string
  r?: Numberish
  rx?: Numberish
  ry?: Numberish
  "stop-color"?: string
  "stop-opacity"?: Numberish
  stroke?: string
  "stroke-dasharray"?: Numberish
  "stroke-dashoffset"?: Numberish
  "stroke-linecap"?: "butt" | "round" | "square"
  "stroke-linejoin"?: "arcs" | "bevel" | "miter" | "miter-clip" | "round"
  "stroke-miterlimit"?: Numberish
  "stroke-opacity"?: Numberish
  "stroke-width"?: Numberish
  "text-anchor"?: "start" | "middle" | "end"
  transform?: string
  "vector-effect"?: string
  viewBox?: string
  width?: Numberish
  x?: Numberish
  x1?: Numberish
  x2?: Numberish
  xmlns?: string
  y?: Numberish
  y1?: Numberish
  y2?: Numberish
}

/** Attributes of a custom element or an unknown tag: the global ones, then anything. */
export type OpenElementAttributes<Target extends Element = HTMLElement> =
  GlobalAttributes<Target> & {
    [attribute: string]: unknown
  }

/** JSX attributes of one HTML tag. */
export type HtmlElementAttributes<Tag extends keyof HTMLElementTagNameMap> = GlobalAttributes<
  HTMLElementTagNameMap[Tag]
> &
  (Tag extends keyof HtmlElementAttributeMap
    ? HtmlElementAttributeMap[Tag]
    : Tag extends `${string}-${string}`
      ? { [attribute: string]: unknown }
      : unknown)

/** Element types per tag, HTML first: `a`, `script`, `style` and `title` exist in both. */
export type NaosIntrinsicElements = {
  [Tag in keyof HTMLElementTagNameMap]: HtmlElementAttributes<Tag>
} & {
  [Tag in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: SvgAttributes<
    SVGElementTagNameMap[Tag]
  >
}

/**
 * Attributes every child component accepts next to its own props: a list
 * `key`, `data-*` and `aria-*` attributes on the host, and `on*` listeners
 * for the child's `event()` emitters. The parent can't see an emitter's
 * detail type, so such a listener's event is `any`; DOM event listeners are
 * typed through {@link ComponentProps}, and a prop the component declares
 * keeps its own type.
 */
export type ComponentAttributes = {
  [attribute: `aria-${string}`]: AttributeValue
  [attribute: `data-${string}`]: AttributeValue
  // A capital letter follows `on` in a listener name, so a prop named `on`
  // stays a prop. Every listener type must be assignable here, which only
  // `any` allows.
  // oxlint-disable-next-line typescript/no-explicit-any
  [attribute: `on${UppercaseLetter}${string}`]: EventHandler<any> | undefined
  key?: string | number
}

type UppercaseLetter =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "F"
  | "G"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M"
  | "N"
  | "O"
  | "P"
  | "Q"
  | "R"
  | "S"
  | "T"
  | "U"
  | "V"
  | "W"
  | "X"
  | "Y"
  | "Z"

/**
 * Props of a child component in JSX: its own props, {@link ComponentAttributes},
 * and typed DOM event listeners on its host for every `on*` name the
 * component doesn't declare.
 */
export type ComponentProps<Props> = [NonNullable<Props>] extends [never]
  ? ComponentAttributes & DomEventHandlers<HTMLElement>
  : ComponentPropsOf<NonNullable<Props>>

// Distributes over union props, so each arm omits the DOM handlers it declares.
// TypeScript also runs intrinsic tags through `LibraryManagedAttributes`;
// their attribute types already map every `on*` name to an event handler and
// pass through unchanged. Open props (`[key: string]: unknown`) still get the
// extras, so their listeners are not implicitly `any`.
type ComponentPropsOf<Props> = Props extends unknown
  ? `on${string}` extends keyof Props
    ? Props extends { [attribute: `on${string}`]: EventHandler | undefined }
      ? Props
      : Props & ComponentAttributes & Omit<DomEventHandlers<HTMLElement>, keyof Props>
    : Props & ComponentAttributes & Omit<DomEventHandlers<HTMLElement>, keyof Props>
  : never
