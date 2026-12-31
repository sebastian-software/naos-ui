//! Numbers the compiler accepts for `<For virtual={{ ... }}>` options.
//!
//! A virtual list creates its layout once, so these options take numbers that
//! can't change afterwards: literals, module-level `const` bindings, imports,
//! and `+`, `-`, `*`, `/` between them.

use std::collections::HashMap;

use oxc_ast::ast::{
    BinaryOperator, BindingPattern, Declaration, Expression, Function, ImportDeclaration,
    ImportDeclarationSpecifier, ImportOrExportKind, Program, Statement, UnaryOperator,
    VariableDeclaration, VariableDeclarationKind,
};
use oxc_span::{GetSpan, Span};

use crate::ast::{declares_component_options, is_replaced_import, is_type_import_specifier};

const DROPPED: StaticBinding = StaticBinding::Rejected(
    "isn't in the compiled module, which drops types, `export const options` and imports from `.wc` modules, inline styles and `@naos-ui/core`",
);
const LOCAL: StaticBinding =
    StaticBinding::Rejected("is declared in the component, so it can change later");
const MUTABLE: StaticBinding = StaticBinding::Rejected("isn't a `const`, so it can change later");
const UNSUPPORTED: &str =
    "Only `+`, `-`, `*` and `/` work here; compute anything else in a module-level `const`.";

/// What an option may read through a name in scope of the component's template.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StaticBinding {
    /// A module-level `const` or an imported value.
    Constant,
    /// `import * as sizes`, read as `sizes.ROW`.
    Namespace,
    /// Anything else, with the reason that follows the name in the diagnostic.
    Rejected(&'static str),
}

/// The names an option can refer to. Unlisted names are globals, functions or
/// classes, which are no constants either.
#[derive(Debug, Clone, Default)]
pub(crate) struct StaticBindings(HashMap<String, StaticBinding>);

/// Why an option can't read an expression, as a sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RejectedNumber {
    pub(crate) reason: String,
    pub(crate) span: Span,
}

impl StaticBindings {
    /// Collects the module bindings of `program` and lets the parameters and
    /// setup variables of `component` shadow them. The compiler rejects every
    /// other setup declaration that has a value.
    pub(crate) fn collect(program: &Program<'_>, component: &Function<'_>) -> Self {
        let mut bindings = Self::default();
        for statement in &program.body {
            match statement {
                Statement::ImportDeclaration(import) => bindings.add_import(import),
                Statement::VariableDeclaration(variables) => bindings.add_variables(variables),
                Statement::ExportDeclaration(export) => match &export.declaration {
                    Declaration::VariableDeclaration(variables)
                        if declares_component_options(variables) =>
                    {
                        bindings.add_declarators(variables, DROPPED);
                    }
                    Declaration::VariableDeclaration(variables) => {
                        bindings.add_variables(variables);
                    }
                    _ => {}
                },
                _ => {}
            }
        }

        for parameter in &component.params.items {
            bindings.add_pattern(&parameter.pattern, LOCAL);
        }
        if let Some(rest) = &component.params.rest {
            bindings.add_pattern(&rest.rest.argument, LOCAL);
        }
        for statement in component.body.iter().flat_map(|body| &body.statements) {
            if let Statement::VariableDeclaration(variables) = statement {
                bindings.add_declarators(variables, LOCAL);
            }
        }
        bindings
    }

    fn add_pattern(&mut self, pattern: &BindingPattern<'_>, binding: StaticBinding) {
        for identifier in pattern.get_binding_identifiers() {
            self.0.insert(identifier.name.to_string(), binding);
        }
    }

    fn add_declarators(&mut self, variables: &VariableDeclaration<'_>, binding: StaticBinding) {
        for declarator in &variables.declarations {
            self.add_pattern(&declarator.id, binding);
        }
    }

    fn add_variables(&mut self, variables: &VariableDeclaration<'_>) {
        let binding = if variables.declare {
            DROPPED
        } else if variables.kind == VariableDeclarationKind::Const {
            StaticBinding::Constant
        } else {
            MUTABLE
        };
        self.add_declarators(variables, binding);
    }

    fn add_import(&mut self, import: &ImportDeclaration<'_>) {
        let dropped = import.import_kind == ImportOrExportKind::Type
            || import.source.value.as_str().is_some_and(is_replaced_import);
        for specifier in import.specifiers.iter().flatten() {
            let binding = if dropped || is_type_import_specifier(specifier) {
                DROPPED
            } else if matches!(
                specifier,
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(_)
            ) {
                StaticBinding::Namespace
            } else {
                StaticBinding::Constant
            };
            self.0.insert(specifier.name().to_string(), binding);
        }
    }

    /// Checks an option value. Returns the number if the expression has only
    /// literals, and `None` if it reads a binding.
    pub(crate) fn check_number(
        &self,
        expression: &Expression<'_>,
    ) -> Result<Option<f64>, RejectedNumber> {
        let expression = expression.get_inner_expression();
        let reason = match expression {
            Expression::NumericLiteral(literal) => return Ok(Some(literal.value)),
            Expression::Identifier(identifier) => {
                let name = identifier.name.as_str();
                match self.0.get(name) {
                    Some(StaticBinding::Constant) => return Ok(None),
                    Some(StaticBinding::Namespace) => format!(
                        "`{name}` is a whole module; read one of its exports, such as `{name}.ROW`."
                    ),
                    Some(StaticBinding::Rejected(reason)) => format!("`{name}` {reason}."),
                    None => format!("`{name}` isn't a module-level `const` or an import."),
                }
            }
            Expression::StaticMemberExpression(member) => {
                if let Expression::Identifier(object) = member.object.get_inner_expression()
                    && self.0.get(object.name.as_str()) == Some(&StaticBinding::Namespace)
                {
                    return Ok(None);
                }
                format!(
                    "The property `{}` can change later; store it in a module-level `const` first.",
                    member.property.name
                )
            }
            Expression::UnaryExpression(unary)
                if matches!(
                    unary.operator,
                    UnaryOperator::UnaryPlus | UnaryOperator::UnaryNegation
                ) =>
            {
                let sign = if unary.operator == UnaryOperator::UnaryPlus {
                    1.0
                } else {
                    -1.0
                };
                return Ok(self
                    .check_number(&unary.argument)?
                    .map(|value| sign * value));
            }
            Expression::BinaryExpression(binary) => {
                let compute = match binary.operator {
                    BinaryOperator::Addition => Some(<f64 as std::ops::Add>::add as fn(_, _) -> _),
                    BinaryOperator::Subtraction => Some(<f64 as std::ops::Sub>::sub as _),
                    BinaryOperator::Multiplication => Some(<f64 as std::ops::Mul>::mul as _),
                    BinaryOperator::Division => Some(<f64 as std::ops::Div>::div as _),
                    _ => None,
                };
                if let Some(compute) = compute {
                    let left = self.check_number(&binary.left)?;
                    let right = self.check_number(&binary.right)?;
                    return Ok(left.zip(right).map(|(left, right)| compute(left, right)));
                }
                UNSUPPORTED.to_owned()
            }
            Expression::CallExpression(_) => {
                "The result of a call can be different every time.".to_owned()
            }
            _ => UNSUPPORTED.to_owned(),
        };
        Err(RejectedNumber {
            reason,
            span: expression.span(),
        })
    }
}
