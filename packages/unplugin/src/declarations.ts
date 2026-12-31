import { renderNaosElementDeclaration, type NaosElementDeclarationInput } from "@naos-ui/compiler"
import type { RolldownPlugin } from "unplugin"

type RolldownTransformContext = ThisParameterType<
  Extract<NonNullable<RolldownPlugin["transform"]>, (...args: never[]) => unknown>
>

/** The syntax tree of a declaration file, as Rolldown's `this.parse()` returns it. */
export type DtsProgram = ReturnType<RolldownTransformContext["parse"]>
type Statement = DtsProgram["body"][number]
type ComponentFunction = Extract<Statement, { params: unknown }>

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
 * exports stays, including the types that props refer to.
 *
 * Returns `null` if the module doesn't declare the component function.
 */
export function renderModuleDeclaration(
  code: string,
  program: DtsProgram,
  component: NaosElementDeclarationInput,
): string | null {
  let output = ""
  let end = 0
  let isRendered = false

  for (const statement of program.body) {
    const componentFunction = findComponentFunction(statement, component.exportName)
    if (componentFunction) {
      // Rendered in place, so the component's doc comment describes the class.
      const propTypes = richPropTypes(code, componentFunction, component.props ?? [])
      output += code.slice(end, statement.start)
      output += renderNaosElementDeclaration({ ...component, propTypes })
      end = statement.end
      isRendered = true
    } else if (isComponentOptions(statement) || isDefaultExportOf(statement, component)) {
      output += code.slice(end, statement.start).replace(TRAILING_DOC_COMMENT, "")
      end = statement.end
    }
  }

  return isRendered ? output + code.slice(end) : null
}

const TRAILING_DOC_COMMENT = /\/\*\*(?:[^*]|\*(?!\/))*\*\/\s*$/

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
function isComponentOptions(statement: Statement): boolean {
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
 * The authored types of props that aren't plain attributes. They can name the
 * module's own types and imports here, because the class ends up in the same
 * module.
 */
function richPropTypes(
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
    if (kind !== "rich") {
      continue
    }
    const hasDefault = defaultValue !== "" && defaultValue !== "undefined"
    if (annotation.type === "TSTypeLiteral") {
      const member = annotation.members.find(
        (candidate) =>
          candidate.type === "TSPropertySignature" &&
          (candidate.key.type === "Identifier"
            ? candidate.key.name
            : candidate.key.type === "Literal" && candidate.key.value) === propName,
      )
      const type = member?.type === "TSPropertySignature" && member.typeAnnotation?.typeAnnotation
      if (type) {
        const text = code.slice(type.start, type.end)
        propTypes[propName] = member.optional && !hasDefault ? `(${text}) | undefined` : text
      }
      continue
    }
    const text = code.slice(annotation.start, annotation.end)
    const propsType = annotation.type === "TSTypeReference" ? text : `(${text})`
    const member = `${propsType}[${JSON.stringify(propName)}]`
    propTypes[propName] = hasDefault ? `Exclude<${member}, undefined>` : member
  }
  return propTypes
}
