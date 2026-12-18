import type { NativeEventDefinition, NativePropDefinition } from "./generated/naos-node-types.js"

/**
 * Canonical prop conversion kinds emitted by the compiler. The generated
 * NAPI surface types `NativePropDefinition.kind` as plain `string`; this
 * union is the authoritative value set.
 */
export type NaosPropKind = "boolean" | "number" | "rich" | "string"

export type NaosElementDeclarationInput = {
  className: string
  exportName?: string | null
  formAssociated?: boolean
  formModel?: string | null
  tagName: string
  props?: readonly NativePropDefinition[]
  events?: readonly NativeEventDefinition[]
}

const PROP_TYPE_BY_KIND: Partial<Record<NaosPropKind, string>> = {
  boolean: "boolean",
  number: "number",
  string: "string",
}

function propType(prop: NativePropDefinition): string {
  // Rich props keep their authored TypeScript type only in the source module;
  // the standalone declaration cannot reference module-local names, so they
  // surface as `unknown` and consumers narrow at the call site.
  return PROP_TYPE_BY_KIND[prop.kind as NaosPropKind] ?? "unknown"
}

/**
 * `HTMLElement` properties a component prop can share a name with. A prop of
 * another type there would make the class incompatible with `HTMLElement`
 * (and break `HTMLElementTagNameMap` in lib.dom), so the DOM type stays.
 */
const HTML_ELEMENT_PROPERTY_TYPES: Readonly<Record<string, string>> = {
  accessKey: "string",
  autocapitalize: "string",
  autofocus: "boolean",
  className: "string",
  dir: "string",
  draggable: "boolean",
  enterKeyHint: "string",
  hidden: "boolean",
  id: "string",
  inert: "boolean",
  inputMode: "string",
  lang: "string",
  nonce: "string",
  slot: "string",
  spellcheck: "boolean",
  tabIndex: "number",
  title: "string",
  translate: "boolean",
}

function eventDetailType(event: NativeEventDefinition): string {
  const detailType = event.detailType?.trim()
  return detailType && isSelfContainedType(detailType) ? detailType : "unknown"
}

/** One entry per event name; repeated names get the union of their details. */
function eventDetailTypes(events: readonly NativeEventDefinition[]): Map<string, string> {
  const details = new Map<string, string[]>()
  for (const event of events) {
    const types = details.get(event.eventName) ?? []
    const type = eventDetailType(event)
    if (!types.includes(type)) types.push(type)
    details.set(event.eventName, types)
  }
  return new Map(
    [...details].map(([name, types]) => [
      name,
      types.includes("unknown")
        ? "unknown"
        : types.length === 1
          ? (types[0] ?? "unknown")
          : types.map((type) => `(${type})`).join(" | "),
    ]),
  )
}

/**
 * Type names a standalone declaration can reference without imports: the
 * TypeScript keywords and utility types plus common ES and DOM globals.
 */
const GLOBAL_TYPE_NAMES = new Set([
  "any",
  "bigint",
  "boolean",
  "false",
  "never",
  "null",
  "number",
  "object",
  "readonly",
  "string",
  "symbol",
  "true",
  "undefined",
  "unknown",
  "void",
  "Array",
  "Blob",
  "Date",
  "Element",
  "Error",
  "Event",
  "File",
  "FileList",
  "HTMLElement",
  "Map",
  "Node",
  "Omit",
  "Partial",
  "Pick",
  "Promise",
  "Readonly",
  "ReadonlyArray",
  "ReadonlyMap",
  "ReadonlySet",
  "Record",
  "RegExp",
  "Required",
  "Set",
  "URL",
])

/**
 * Whether an event detail type, as written in the component source, still
 * type-checks in a declaration file that has no access to the module's own
 * types or imports. Object keys and string literals are fine; any other
 * name must be a global. Conditional types are rejected because their
 * branches look like object keys.
 */
function isSelfContainedType(type: string): boolean {
  if (/`[^`]*\$\{/.test(type)) {
    return false
  }
  const text = type.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
  if (/\bextends\b|\btypeof\b|\bimport\b/.test(text)) {
    return false
  }
  for (const match of text.matchAll(/[\p{ID_Start}_$][\p{ID_Continue}$\u200c\u200d]*/gu)) {
    const rest = text.slice(match.index + match[0].length)
    if (/^\s*\??\s*:/.test(rest)) {
      continue
    }
    if (!GLOBAL_TYPE_NAMES.has(match[0])) {
      return false
    }
  }
  return true
}

/**
 * Renders a standalone `.d.ts`/`.d.mts` module declaration for one compiled
 * Naos component: the element class with typed properties, typed
 * `addEventListener`/`removeEventListener` overloads for the component's
 * `event()` declarations, the module exports matching the generated
 * JavaScript, and the global `HTMLElementTagNameMap` augmentation.
 *
 * The class name itself is exported as a type only, because the generated
 * JavaScript exports the class under `exportName` and as the default.
 * Event detail types that name module-local or imported types surface as
 * `unknown`.
 */
export function renderNaosElementDeclaration(input: NaosElementDeclarationInput): string {
  const { className, tagName } = input
  const props = input.props ?? []
  const events = eventDetailTypes(input.events ?? [])
  const eventMapName = `${className}EventMap`
  const lines: string[] = []

  lines.push(`declare class ${className} extends HTMLElement {`)
  if (input.formAssociated) {
    lines.push(
      "  static readonly formAssociated: true;",
      "  get form(): HTMLFormElement | null;",
      "  get labels(): NodeList;",
      "  get validity(): ValidityState;",
      "  get validationMessage(): string;",
      "  get willValidate(): boolean;",
      "  checkValidity(): boolean;",
      "  reportValidity(): boolean;",
      "  setCustomValidity(message: string): void;",
    )
  }
  if (input.formModel === "checked" || input.formModel === "value") {
    const checked = input.formModel === "checked"
    const type = checked ? "boolean" : "string"
    for (const name of [input.formModel, checked ? "defaultChecked" : "defaultValue"]) {
      lines.push(`  get ${name}(): ${type};`, `  set ${name}(value: ${type});`)
    }
  }
  for (const prop of props) {
    const type = propType(prop)
    const domType = Object.hasOwn(HTML_ELEMENT_PROPERTY_TYPES, prop.propName)
      ? HTML_ELEMENT_PROPERTY_TYPES[prop.propName]
      : undefined
    if (domType === undefined || domType === type) {
      lines.push(`  ${prop.propName}: ${type};`)
    }
  }
  if (events.size > 0) {
    lines.push(
      `  addEventListener<Type extends keyof ${eventMapName}>(type: Type, listener: (this: ${className}, event: ${eventMapName}[Type]) => void, options?: boolean | AddEventListenerOptions): void;`,
      `  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;`,
      `  removeEventListener<Type extends keyof ${eventMapName}>(type: Type, listener: (this: ${className}, event: ${eventMapName}[Type]) => void, options?: boolean | EventListenerOptions): void;`,
      `  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;`,
    )
  }
  lines.push(`}`)

  if (events.size > 0) {
    // Omitting the declared names keeps an event such as `click` with its own
    // detail type from clashing with the DOM's event of the same name.
    const names = [...events.keys()].map((name) => JSON.stringify(name)).join(" | ")
    lines.push(``, `export interface ${eventMapName} extends Omit<HTMLElementEventMap, ${names}> {`)
    for (const [name, detailType] of events) {
      lines.push(`  ${JSON.stringify(name)}: CustomEvent<${detailType}>;`)
    }
    lines.push(`}`)
  }

  lines.push(``)
  if (input.exportName === className) {
    lines.push(`export { ${className} };`)
  } else {
    lines.push(`export type { ${className} };`)
    if (input.exportName) {
      lines.push(`export { ${className} as ${input.exportName} };`)
    }
  }
  lines.push(`export default ${className};`, ``)

  lines.push(
    `declare global {`,
    `  interface HTMLElementTagNameMap {`,
    `    ${JSON.stringify(tagName)}: ${className};`,
    `  }`,
    `}`,
    ``,
  )

  return lines.join("\n")
}
