//! Numbers the compiler accepts for `<For virtual={{ ... }}>` options.
//!
//! A virtual list creates its layout once, so these options take numbers that
//! can't change afterwards: literals, module-level `const` bindings, imports,
//! and `+`, `-`, `*`, `/` between them. Literals are computed here. Anything
//! that reads a binding is rebuilt as a JavaScript expression that is valid at
//! module scope.

use std::collections::HashMap;

use oxc_ast::ast::{
    BinaryOperator, BindingPattern, Declaration, Expression, Function, ImportDeclaration,
    ImportDeclarationSpecifier, ImportOrExportKind, Program, Statement, UnaryOperator,
    VariableDeclaration, VariableDeclarationKind,
};
use oxc_span::{GetSpan, Span};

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

/// A value that is fixed when the module loads.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum StaticNumber {
    /// Only literals: the compiler knows the value.
    Value(f64),
    /// Reads at least one binding: a JavaScript expression without TypeScript
    /// syntax or comments.
    Expression(String),
}

/// Why an expression isn't a [`StaticNumber`], as a sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RejectedNumber {
    pub(crate) reason: String,
    pub(crate) span: Span,
}

impl StaticBindings {
    /// Collects the module bindings of `program` and lets the parameters and
    /// setup declarations of `component` shadow them.
    pub(crate) fn collect(program: &Program<'_>, component: &Function<'_>) -> Self {
        let mut bindings = Self::default();
        for statement in &program.body {
            bindings.add_module_statement(statement);
        }
        bindings.shadow_component_bindings(component);
        bindings
    }

    fn add(&mut self, name: &str, binding: StaticBinding) {
        self.0.insert(name.to_owned(), binding);
    }

    fn add_pattern(&mut self, pattern: &BindingPattern<'_>, binding: StaticBinding) {
        for identifier in pattern.get_binding_identifiers() {
            self.add(identifier.name.as_str(), binding);
        }
    }

    fn add_module_statement(&mut self, statement: &Statement<'_>) {
        match statement {
            Statement::ImportDeclaration(import) => self.add_import(import),
            Statement::VariableDeclaration(declaration) => self.add_variables(declaration),
            Statement::ExportDeclaration(export) => {
                if let Declaration::VariableDeclaration(declaration) = &export.declaration {
                    self.add_variables(declaration);
                    if self.0.contains_key("options") {
                        self.add(
                            "options",
                            StaticBinding::Rejected(
                                "holds the component's compile options, which the output doesn't keep",
                            ),
                        );
                    }
                }
            }
            _ => {}
        }
    }

    fn add_variables(&mut self, declaration: &VariableDeclaration<'_>) {
        let binding = if declaration.declare {
            StaticBinding::Rejected("is only declared, so the module has no value for it")
        } else if declaration.kind == VariableDeclarationKind::Const {
            StaticBinding::Constant
        } else {
            StaticBinding::Rejected("isn't a `const`, so it can change later")
        };
        for declarator in &declaration.declarations {
            self.add_pattern(&declarator.id, binding);
        }
    }

    fn add_import(&mut self, import: &ImportDeclaration<'_>) {
        let type_only = StaticBinding::Rejected("is imported as a type, so it has no value");
        let source = import.source.value.as_str().unwrap_or_default();
        // The generated module replaces these imports with its own.
        let dropped = if source.contains(".wc") {
            Some(StaticBinding::Rejected(
                "is imported from a `.wc` module, and the output keeps only components from there",
            ))
        } else if source == "@naos-ui/core" || source.ends_with("?inline") {
            Some(StaticBinding::Rejected(
                "is an import that the output doesn't keep",
            ))
        } else {
            None
        };
        for specifier in import.specifiers.iter().flatten() {
            let (local, binding) = match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(named) => (
                    &named.local,
                    if named.import_kind == ImportOrExportKind::Type {
                        type_only
                    } else {
                        StaticBinding::Constant
                    },
                ),
                ImportDeclarationSpecifier::ImportDefaultSpecifier(default) => {
                    (&default.local, StaticBinding::Constant)
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(namespace) => {
                    (&namespace.local, StaticBinding::Namespace)
                }
            };
            let binding = if import.import_kind == ImportOrExportKind::Type {
                type_only
            } else {
                dropped.unwrap_or(binding)
            };
            self.add(local.name.as_str(), binding);
        }
    }

    fn shadow_component_bindings(&mut self, component: &Function<'_>) {
        let local = StaticBinding::Rejected("is declared in the component, so it can change later");
        for parameter in &component.params.items {
            self.add_pattern(&parameter.pattern, local);
        }
        if let Some(rest) = &component.params.rest {
            self.add_pattern(&rest.rest.argument, local);
        }
        for statement in component.body.iter().flat_map(|body| &body.statements) {
            match statement.as_declaration() {
                Some(Declaration::VariableDeclaration(declaration)) => {
                    for declarator in &declaration.declarations {
                        self.add_pattern(&declarator.id, local);
                    }
                }
                Some(declaration) => {
                    if let Some(identifier) = declaration.id() {
                        self.add(identifier.name.as_str(), local);
                    }
                }
                None => {}
            }
        }
    }

    /// Lowers an option value.
    pub(crate) fn lower_number(
        &self,
        expression: &Expression<'_>,
    ) -> Result<StaticNumber, RejectedNumber> {
        let expression = expression.get_inner_expression();
        let reject = |reason: String| {
            Err(RejectedNumber {
                reason,
                span: expression.span(),
            })
        };
        match expression {
            Expression::NumericLiteral(literal) => Ok(StaticNumber::Value(literal.value)),
            Expression::Identifier(identifier) => {
                let name = identifier.name.as_str();
                match self.0.get(name) {
                    Some(StaticBinding::Constant) => Ok(StaticNumber::Expression(name.to_owned())),
                    Some(StaticBinding::Namespace) => reject(format!(
                        "`{name}` is a whole module; read one of its exports, such as `{name}.ROW`."
                    )),
                    Some(StaticBinding::Rejected(reason)) => reject(format!("`{name}` {reason}.")),
                    None => reject(format!(
                        "`{name}` isn't a module-level `const` or an import."
                    )),
                }
            }
            Expression::StaticMemberExpression(member) if !member.optional => {
                let property = member.property.name.as_str();
                if let Expression::Identifier(object) = member.object.get_inner_expression()
                    && self.0.get(object.name.as_str()) == Some(&StaticBinding::Namespace)
                {
                    return Ok(StaticNumber::Expression(format!(
                        "{}.{property}",
                        object.name
                    )));
                }
                reject(format!(
                    "The property `{property}` can change later; store it in a module-level `const` first."
                ))
            }
            Expression::UnaryExpression(unary) => {
                let argument = self.lower_number(&unary.argument)?;
                match (unary.operator, argument) {
                    (UnaryOperator::UnaryPlus, StaticNumber::Value(value)) => {
                        Ok(StaticNumber::Value(value))
                    }
                    (UnaryOperator::UnaryNegation, StaticNumber::Value(value)) => {
                        Ok(StaticNumber::Value(-value))
                    }
                    (
                        operator @ (UnaryOperator::UnaryPlus | UnaryOperator::UnaryNegation),
                        StaticNumber::Expression(source),
                    ) => Ok(StaticNumber::Expression(format!(
                        "({}{source})",
                        operator.as_str()
                    ))),
                    _ => reject(UNSUPPORTED_REASON.to_owned()),
                }
            }
            Expression::BinaryExpression(binary) => {
                let compute = match binary.operator {
                    BinaryOperator::Addition => |left: f64, right: f64| left + right,
                    BinaryOperator::Subtraction => |left: f64, right: f64| left - right,
                    BinaryOperator::Multiplication => |left: f64, right: f64| left * right,
                    BinaryOperator::Division => |left: f64, right: f64| left / right,
                    _ => return reject(UNSUPPORTED_REASON.to_owned()),
                };
                let left = self.lower_number(&binary.left)?;
                let right = self.lower_number(&binary.right)?;
                if let (StaticNumber::Value(left), StaticNumber::Value(right)) = (&left, &right) {
                    return Ok(StaticNumber::Value(compute(*left, *right)));
                }
                Ok(StaticNumber::Expression(format!(
                    "({} {} {})",
                    left.into_source(),
                    binary.operator.as_str(),
                    right.into_source()
                )))
            }
            Expression::CallExpression(_) => {
                reject("The result of a call can be different every time.".to_owned())
            }
            _ => reject(UNSUPPORTED_REASON.to_owned()),
        }
    }
}

const UNSUPPORTED_REASON: &str =
    "Only `+`, `-`, `*` and `/` work here; compute anything else in a module-level `const`.";

impl StaticNumber {
    /// Removes the parentheses that `lower_number()` puts around a compound
    /// expression, which only an operand needs.
    pub(crate) fn unwrapped(self) -> Self {
        match self {
            Self::Expression(source) => Self::Expression(
                source
                    .strip_prefix('(')
                    .and_then(|source| source.strip_suffix(')'))
                    .map_or_else(|| source.clone(), str::to_owned),
            ),
            value @ Self::Value(_) => value,
        }
    }

    /// JavaScript source of the number, usable as an operand.
    fn into_source(self) -> String {
        match self {
            Self::Expression(source) => source,
            // `Display` prints `inf` and `-inf`, which JavaScript doesn't know.
            Self::Value(value) if value.is_infinite() => if value > 0.0 {
                "Infinity"
            } else {
                "(-Infinity)"
            }
            .to_owned(),
            Self::Value(value) => value.to_string(),
        }
    }
}
