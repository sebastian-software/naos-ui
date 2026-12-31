import { renderNaosElementDeclaration, type NaosElementDeclarationInput } from "@naos-ui/compiler"
import type { RolldownPlugin } from "unplugin"

type RolldownTransformContext = ThisParameterType<
  Extract<NonNullable<RolldownPlugin["transform"]>, (...args: never[]) => unknown>
>

/** The syntax tree of a declaration file, as Rolldown's `this.parse()` returns it. */
export type DtsProgram = ReturnType<RolldownTransformContext["parse"]>
type Statement = DtsProgram["body"][number]
type ComponentFunction = Extract<Statement, { params: unknown }>
type TypeNode = Extract<Statement, { type: "TSTypeAliasDeclaration" }>["typeAnnotation"]

/**
 * The component source that `rolldown-plugin-dts` (and so tsdown) generates the
 * declaration module `id` from: `card.wc.d.ts` comes from `card.wc.tsx`.
 */
export function componentSourcePath(id: string): string | null {
  return id.endsWith(".d.ts") ? `${id.slice(0, -".d.ts".length)}.tsx` : null
}

/**
 * Turns the declarations TypeScript emits for a component's source into those
 * of its compiled module. The source exports a function and `options`, the
 * compiled module exports the element class instead. Everything else the module
 * exports stays, including the types that props refer to. Both the function and
 * `options` also stay as local declarations, for types that refer to them, such
 * as `Parameters<typeof Card>[0]`. Bundling removes them when nothing does.
 *
 * The class gets another name if the module has a type of its own that is
 * called `CardElement`. Only the module's exports matter to its users.
 *
 * Returns `null` if the module doesn't declare the component function, or if
 * it already declares the class. tsdown can run this twice on one module.
 */
export function renderModuleDeclaration(
  code: string,
  program: DtsProgram,
  component: NaosElementDeclarationInput,
): string | null {
  if (program.body.some((node) => isRenderedClass(node, component.className))) {
    return null
  }
  const names = declaredNames(program)
  let className = component.className
  while (names.has(className) || names.has(`${className}EventMap`)) {
    className += "_"
  }

  let output = ""
  let end = 0
  let isRendered = false

  for (const statement of program.body) {
    const componentFunction = findComponentFunction(statement, component.exportName)
    if (componentFunction) {
      // Rendered in place, so the component's doc comment describes the class.
      const propTypes = UTILITY_TYPES.some((name) => names.has(name))
        ? {}
        : authoredPropTypes(code, componentFunction, component.props ?? [])
      const declaration = renderNaosElementDeclaration({ ...component, className, propTypes })
      output += code.slice(end, statement.start)
      output +=
        className === component.className
          ? declaration
          : declaration.replace(`export type { ${className} };\n`, "")
      output += renderLocal(code, componentFunction)
      end = statement.end
      isRendered = true
    } else if (isComponentOptions(statement)) {
      output += code.slice(end, statement.start).replace(TRAILING_DOC_COMMENT, "")
      output += renderLocal(code, statement.declaration)
      end = statement.end
    } else if (isDefaultExportOf(statement, component)) {
      output += code.slice(end, statement.start).replace(TRAILING_DOC_COMMENT, "")
      end = statement.end
    }
  }

  return isRendered ? output + code.slice(end) : null
}

const TRAILING_DOC_COMMENT = /\/\*\*(?:[^*]|\*(?!\/))*\*\/\s*$/

/** What `authoredPropTypes()` uses. A module can have types of the same name. */
const UTILITY_TYPES = ["Exclude", "NonNullable"]

function isRenderedClass(statement: Statement, className: string): boolean {
  return (
    statement.type === "ClassDeclaration" && statement.id?.name.replace(/_+$/, "") === className
  )
}

/** The names a module declares or imports at its top level. */
function declaredNames(program: DtsProgram): Set<string> {
  const names = new Set<string>()
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        names.add(specifier.local.name)
      }
      continue
    }
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
    if (declaration && "id" in declaration && declaration.id?.type === "Identifier") {
      names.add(declaration.id.name)
    } else if (declaration?.type === "VariableDeclaration") {
      for (const { id } of declaration.declarations) {
        if (id.type === "Identifier") {
          names.add(id.name)
        }
      }
    }
  }
  return names
}

/** The declaration without its `export`. */
function renderLocal(code: string, declaration: { start: number; end: number }): string {
  const text = code.slice(declaration.start, declaration.end)
  return text.startsWith("declare ") ? `${text}\n` : `declare ${text}\n`
}

function findComponentFunction(
  statement: Statement,
  name: string | null | undefined,
): ComponentFunction | null {
  const declaration =
    statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
      ? statement.declaration
      : statement
  return (declaration?.type === "FunctionDeclaration" ||
    declaration?.type === "TSDeclareFunction") &&
    declaration.id?.name === name
    ? declaration
    : null
}

/** `export const options`, which the compiler reads and then drops. */
function isComponentOptions(statement: Statement): statement is Extract<
  Statement,
  { type: "ExportNamedDeclaration" }
> & {
  declaration: { start: number; end: number }
} {
  if (
    statement.type !== "ExportNamedDeclaration" ||
    statement.declaration?.type !== "VariableDeclaration"
  ) {
    return false
  }
  const id = statement.declaration.declarations[0]?.id
  return id?.type === "Identifier" && id.name === "options"
}

/** `export default Card`; the rendered declaration has its own default export. */
function isDefaultExportOf(
  statement: Statement,
  { exportName }: NaosElementDeclarationInput,
): boolean {
  return (
    statement.type === "ExportDefaultDeclaration" &&
    statement.declaration.type === "Identifier" &&
    statement.declaration.name === exportName
  )
}

/**
 * The types of props as the component's author wrote them. They can name the
 * module's own types and imports here, because the class ends up in the same
 * module.
 */
function authoredPropTypes(
  code: string,
  componentFunction: ComponentFunction,
  props: NonNullable<NaosElementDeclarationInput["props"]>,
): Record<string, string> {
  const parameter = componentFunction.params[0]
  const annotation =
    parameter && "typeAnnotation" in parameter ? parameter.typeAnnotation?.typeAnnotation : null
  // A type parameter of the function has no meaning on the class.
  if (!annotation || componentFunction.typeParameters) {
    return {}
  }

  const propTypes: Record<string, string> = {}
  for (const { defaultValue, kind, propName } of props) {
    const type = authoredType(code, annotation, propName)
    if (type === null) {
      continue
    }
    const hasDefault = defaultValue !== "" && defaultValue !== "undefined"
    if (kind === "rich") {
      propTypes[propName] = hasDefault ? `Exclude<${type}, undefined>` : type
    } else if (kind === "string" || kind === "number") {
      // A prop without a default starts as `""` or `0`, whatever its type says.
      const isUnset = defaultValue === '""' || defaultValue === "0"
      propTypes[propName] = `NonNullable<${type}>${isUnset ? ` | ${defaultValue}` : ""}`
    }
  }
  return propTypes
}

function authoredType(code: string, annotation: TypeNode, propName: string): string | null {
  if (annotation.type !== "TSTypeLiteral") {
    const text = code.slice(annotation.start, annotation.end)
    const propsType = annotation.type === "TSTypeReference" ? text : `(${text})`
    return `${propsType}[${JSON.stringify(propName)}]`
  }
  const member = annotation.members.find(
    (candidate) =>
      candidate.type === "TSPropertySignature" &&
      (candidate.key.type === "Identifier"
        ? candidate.key.name
        : candidate.key.type === "Literal" && candidate.key.value) === propName,
  )
  const type = member?.type === "TSPropertySignature" && member.typeAnnotation?.typeAnnotation
  if (!type) {
    return null
  }
  const text = code.slice(type.start, type.end)
  return member.optional ? `(${text}) | undefined` : text
}
