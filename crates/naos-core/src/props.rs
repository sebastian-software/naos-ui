//! Lowers a function component's destructured props parameter from the OXC
//! AST: prop names, local bindings, default expressions, and the prop kinds
//! the TypeScript annotation declares.

use oxc_ast::ast::{
    BindingPattern, Declaration, Expression, FormalParameters, ObjectPattern, Program, PropertyKey,
    Statement, TSInterfaceDeclaration, TSLiteral, TSSignature, TSType, TSTypeAliasDeclaration,
    TSTypeName,
};
use oxc_span::{GetSpan, Span};

use crate::ast::{AstMetadata, SourceSpan};
use crate::error::{
    CompilerError, CompilerResult, DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS,
    DIAGNOSTIC_HINT_FUNCTION_PROPS, unsupported, unsupported_with_code_and_span,
};
use crate::model::{DiagnosticSpan, PropKind};
use crate::strip_types::TypeErasurePlan;

/// Type references resolve through at most this many local aliases,
/// interfaces, and `extends` clauses, which also stops reference cycles.
const MAX_TYPE_RESOLUTION_DEPTH: usize = 8;

/// One destructured prop of a function component.
#[derive(Debug, Clone)]
pub(crate) struct AstFunctionProp {
    /// Public property name, the destructuring key.
    pub(crate) prop_name: String,
    /// Local binding name inside the component.
    pub(crate) local_name: String,
    /// Default expression source, parenthesized when it would not bind as
    /// one operand next to `??`.
    pub(crate) default_value: Option<String>,
    /// Kind of a primitive literal default (`"x"`, `1`, `-1`, `true`).
    pub(crate) default_kind: Option<PropKind>,
    /// What the props type annotation says about this prop.
    pub(crate) annotation: PropAnnotation,
    /// Source span of the destructured property.
    pub(crate) span: DiagnosticSpan,
}

/// What the props type annotation declares for one prop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PropAnnotation {
    /// The props parameter has no type annotation.
    Absent,
    /// The annotation declares this member. `None` means its type is only
    /// `undefined` or `null`, which says nothing about the kind.
    Member(Option<PropKind>),
    /// The annotation is present but does not resolve to this member, for
    /// example an imported type or an `extends` clause the compiler cannot
    /// follow.
    Unresolved,
}

fn function_props_error(message: impl Into<String>, span: Span) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS,
        message,
        DIAGNOSTIC_HINT_FUNCTION_PROPS,
        SourceSpan::from_oxc(span).to_diagnostic(),
    )
}

/// Lowers the props parameter of a function component.
pub(crate) fn lower_function_props(
    source: &str,
    program: &Program<'_>,
    params: &FormalParameters<'_>,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
) -> CompilerResult<Vec<AstFunctionProp>> {
    if let Some(rest) = &params.rest {
        return Err(function_props_error(
            "Function components take one destructured props object, not rest parameters.",
            rest.span,
        ));
    }
    let Some(parameter) = params.items.first() else {
        return Ok(Vec::new());
    };
    if let Some(extra) = params.items.get(1) {
        return Err(function_props_error(
            "Function components take one destructured props object; further parameters are never passed.",
            extra.span,
        ));
    }
    let pattern = match &parameter.pattern {
        BindingPattern::ObjectPattern(pattern) => pattern,
        BindingPattern::BindingIdentifier(identifier) => {
            return Err(function_props_error(
                format!(
                    "Props must be destructured; `{}` would not be defined in the generated element. Write `function Name({{ label = \"\" }}: Props)`.",
                    identifier.name
                ),
                parameter.span,
            ));
        }
        _ => {
            return Err(function_props_error(
                "Props must be a destructured object, for example `function Name({ label = \"\" }: Props)`.",
                parameter.span,
            ));
        }
    };
    // `{} as Props` and `{} satisfies Props` erase to `{}`.
    if let Some(initializer) = &parameter.initializer
        && !matches!(
            initializer.get_inner_expression(),
            Expression::ObjectExpression(object) if object.properties.is_empty()
        )
    {
        return Err(function_props_error(
            "The props parameter may only default to `{}`. Give each prop its own default instead, for example `{ label = \"Hello\" }`.",
            initializer.span(),
        ));
    }
    let members = parameter
        .type_annotation
        .as_ref()
        .map(|annotation| TypeMembers::resolve(program, &annotation.type_annotation));
    lower_object_pattern(source, pattern, members.as_ref(), erasure, metadata)
}

fn lower_object_pattern(
    source: &str,
    pattern: &ObjectPattern<'_>,
    members: Option<&TypeMembers>,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
) -> CompilerResult<Vec<AstFunctionProp>> {
    if let Some(rest) = &pattern.rest {
        return Err(function_props_error(
            "Function component rest props are not supported in the current compiler milestone.",
            rest.span,
        ));
    }
    let mut props = Vec::with_capacity(pattern.properties.len());
    for property in &pattern.properties {
        let key = match &property.key {
            PropertyKey::StaticIdentifier(identifier) => identifier.name.as_str(),
            PropertyKey::StaticStringLiteral(literal) => {
                let Some(value) = literal.value.as_str() else {
                    return Err(function_props_error(
                        "Prop names must be static identifiers.",
                        property.span,
                    ));
                };
                value
            }
            _ => {
                return Err(function_props_error(
                    "Prop names must be static identifiers.",
                    property.span,
                ));
            }
        };
        if !is_prop_name(key) {
            return Err(function_props_error(
                format!(
                    "Prop name `{key}` must be an identifier that starts with an ASCII letter and continues with letters, digits, or `_`, because it names both a property and an attribute. Use camelCase, for example `ariaLabel` for the `aria-label` attribute."
                ),
                property.span,
            ));
        }
        let (binding, default) = match &property.value {
            BindingPattern::AssignmentPattern(assignment) => {
                (&assignment.left, Some(&assignment.right))
            }
            binding => (binding, None),
        };
        let BindingPattern::BindingIdentifier(local) = binding else {
            return Err(function_props_error(
                format!(
                    "Prop `{key}` must bind to a plain local name; nested destructuring is not supported."
                ),
                property.span,
            ));
        };
        // Local names become shorthand object keys in generated code, where
        // `__proto__` would set the prototype instead of a property.
        if local.name == "__proto__" {
            return Err(function_props_error(
                format!("Prop `{key}` cannot bind to the local name `__proto__`."),
                property.span,
            ));
        }
        let default_value = default
            .map(|expression| default_value_source(source, expression, erasure, metadata))
            .transpose()?;
        let annotation = match members {
            None => PropAnnotation::Absent,
            Some(members) => members.annotation_for(key),
        };
        props.push(AstFunctionProp {
            prop_name: key.to_owned(),
            local_name: local.name.as_str().to_owned(),
            default_value,
            default_kind: default.and_then(literal_kind),
            annotation,
            span: SourceSpan::from_oxc(property.span).to_diagnostic(),
        });
    }
    Ok(props)
}

/// Prop names become class members, object keys, and (kebab-cased)
/// attribute names in generated code, so they stay plain ASCII identifiers
/// that start with a letter. That keeps the attribute name non-empty (`_`
/// would kebab-case to nothing) and rules out special keys such as
/// `__proto__`.
fn is_prop_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic())
        && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

fn default_value_source(
    source: &str,
    expression: &Expression<'_>,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
) -> CompilerResult<String> {
    // Type-only wrappers (`true as const`, `1!`, `"x" satisfies Tone`) erase
    // on the client, so the default is their operand; DSD prerendering then
    // evaluates plain JavaScript.
    let expression = expression.get_inner_expression();
    let span = expression.span();
    let start = span.start as usize;
    let end = span.end as usize;
    if end > source.len() || start > end {
        return Err(unsupported("OXC AST span did not align with source text."));
    }
    let erased = erasure.slice(source, start, end);
    let text = erased.trim();
    let result = if binds_as_single_operand(expression) {
        text.to_owned()
    } else {
        format!("({text})")
    };
    metadata.record_static_expr(&result, expression);
    Ok(result)
}

/// Whether the expression can appear as the right operand of `??` and as an
/// object property value without parentheses.
const fn binds_as_single_operand(expression: &Expression<'_>) -> bool {
    matches!(
        expression,
        Expression::BooleanLiteral(_)
            | Expression::NullLiteral(_)
            | Expression::NumericLiteral(_)
            | Expression::BigIntLiteral(_)
            | Expression::StringLiteral(_)
            | Expression::TemplateLiteral(_)
            | Expression::RegExpLiteral(_)
            | Expression::Identifier(_)
            | Expression::StaticMemberExpression(_)
            | Expression::ComputedMemberExpression(_)
            | Expression::CallExpression(_)
            | Expression::NewExpression(_)
            | Expression::ArrayExpression(_)
            | Expression::ObjectExpression(_)
            | Expression::ParenthesizedExpression(_)
            | Expression::UnaryExpression(_)
            | Expression::TaggedTemplateExpression(_)
    )
}

/// Kind of a primitive literal default, or `None` for any other expression.
fn literal_kind(expression: &Expression<'_>) -> Option<PropKind> {
    match expression {
        Expression::ParenthesizedExpression(inner) => literal_kind(&inner.expression),
        // `satisfies` and `!` keep the literal's own type.
        Expression::TSSatisfiesExpression(inner) => literal_kind(&inner.expression),
        Expression::TSNonNullExpression(inner) => literal_kind(&inner.expression),
        // `as const` and a same-kind `as` keep the kind; a wider cast such
        // as `0 as number | string` does not declare a primitive default.
        Expression::TSAsExpression(cast) => {
            let kind = literal_kind(&cast.expression)?;
            (is_const_type(&cast.type_annotation)
                || prop_kind_for_type(&cast.type_annotation) == Some(kind))
            .then_some(kind)
        }
        Expression::BooleanLiteral(_) => Some(PropKind::Boolean),
        Expression::NumericLiteral(_) => Some(PropKind::Number),
        Expression::UnaryExpression(unary)
            if unary.operator.is_arithmetic()
                && matches!(unary.argument, Expression::NumericLiteral(_)) =>
        {
            Some(PropKind::Number)
        }
        Expression::StringLiteral(_) | Expression::TemplateLiteral(_) => Some(PropKind::String),
        _ => None,
    }
}

fn is_const_type(ty: &TSType<'_>) -> bool {
    matches!(
        ty,
        TSType::TSTypeReference(reference)
            if matches!(&reference.type_name, TSTypeName::IdentifierReference(name) if name.name == "const")
    )
}

/// Members a props type annotation declares, resolved through inline type
/// literals, local `type` aliases and `interface`s, intersections, and local
/// `extends` clauses.
struct TypeMembers {
    members: Vec<(String, Option<PropKind>)>,
    complete: bool,
}

impl TypeMembers {
    fn resolve(program: &Program<'_>, annotation: &TSType<'_>) -> Self {
        let mut members = Self {
            members: Vec::new(),
            complete: true,
        };
        members.collect_type(program, annotation, 0);
        members
    }

    /// An intersection can declare a member more than once, for example
    /// `{ count?: unknown } & { count?: number }`. The narrowest declaration
    /// wins, so a primitive kind beats `Rich`.
    fn annotation_for(&self, name: &str) -> PropAnnotation {
        let mut declared = self
            .members
            .iter()
            .filter(|(member, _)| member == name)
            .map(|(_, kind)| *kind)
            .peekable();
        let Some(&first) = declared.peek() else {
            return PropAnnotation::Unresolved;
        };
        PropAnnotation::Member(
            declared
                .find(|kind| kind.is_some_and(|kind| kind != PropKind::Rich))
                .unwrap_or(first),
        )
    }

    fn collect_type(&mut self, program: &Program<'_>, ty: &TSType<'_>, depth: usize) {
        match ty {
            TSType::TSTypeLiteral(literal) => self.collect_signatures(&literal.members),
            TSType::TSIntersectionType(intersection) => {
                for part in &intersection.types {
                    self.collect_type(program, part, depth);
                }
            }
            TSType::TSParenthesizedType(parenthesized) => {
                self.collect_type(program, &parenthesized.type_annotation, depth);
            }
            TSType::TSTypeReference(reference) => match &reference.type_name {
                TSTypeName::IdentifierReference(name) => {
                    self.collect_named(program, name.name.as_str(), depth);
                }
                _ => self.complete = false,
            },
            _ => self.complete = false,
        }
    }

    fn collect_named(&mut self, program: &Program<'_>, name: &str, depth: usize) {
        if depth >= MAX_TYPE_RESOLUTION_DEPTH {
            self.complete = false;
            return;
        }
        let mut found = false;
        for declaration in local_type_declarations(program) {
            match declaration {
                LocalTypeDeclaration::Alias(alias) if alias.id.name == name => {
                    found = true;
                    self.collect_type(program, &alias.type_annotation, depth + 1);
                }
                // Interfaces with one name merge, so every declaration counts.
                LocalTypeDeclaration::Interface(interface) if interface.id.name == name => {
                    found = true;
                    self.collect_interface(program, interface, depth + 1);
                }
                _ => {}
            }
        }
        if !found {
            self.complete = false;
        }
    }

    fn collect_interface(
        &mut self,
        program: &Program<'_>,
        interface: &TSInterfaceDeclaration<'_>,
        depth: usize,
    ) {
        self.collect_signatures(&interface.body.body);
        for heritage in &interface.extends {
            match &heritage.type_name {
                TSTypeName::IdentifierReference(parent) => {
                    self.collect_named(program, parent.name.as_str(), depth);
                }
                _ => self.complete = false,
            }
        }
    }

    fn collect_signatures(&mut self, signatures: &[TSSignature<'_>]) {
        for signature in signatures {
            match signature {
                TSSignature::TSPropertySignature(property) if !property.key.is_computed() => {
                    let Some(name) = static_property_key(&property.key) else {
                        continue;
                    };
                    let kind = property
                        .type_annotation
                        .as_ref()
                        .map_or(Some(PropKind::Rich), |annotation| {
                            prop_kind_for_type(&annotation.type_annotation)
                        });
                    self.members.push((name.to_owned(), kind));
                }
                TSSignature::TSMethodSignature(method) if !method.key.is_computed() => {
                    if let Some(name) = static_property_key(&method.key) {
                        self.members.push((name.to_owned(), Some(PropKind::Rich)));
                    }
                }
                // An index signature admits members the compiler cannot list.
                TSSignature::TSIndexSignature(_) => self.complete = false,
                _ => {}
            }
        }
    }
}

fn static_property_key<'a>(key: &'a PropertyKey<'a>) -> Option<&'a str> {
    match key {
        PropertyKey::StaticIdentifier(identifier) => Some(identifier.name.as_str()),
        PropertyKey::StaticStringLiteral(literal) => literal.value.as_str(),
        _ => None,
    }
}

enum LocalTypeDeclaration<'p, 'a> {
    Alias(&'p TSTypeAliasDeclaration<'a>),
    Interface(&'p TSInterfaceDeclaration<'a>),
}

fn local_type_declarations<'p, 'a>(
    program: &'p Program<'a>,
) -> impl Iterator<Item = LocalTypeDeclaration<'p, 'a>> {
    program.body.iter().filter_map(|statement| match statement {
        Statement::TSTypeAliasDeclaration(alias) => Some(LocalTypeDeclaration::Alias(alias)),
        Statement::TSInterfaceDeclaration(interface) => {
            Some(LocalTypeDeclaration::Interface(interface))
        }
        Statement::ExportDeclaration(export) => match &export.declaration {
            Declaration::TSTypeAliasDeclaration(alias) => Some(LocalTypeDeclaration::Alias(alias)),
            Declaration::TSInterfaceDeclaration(interface) => {
                Some(LocalTypeDeclaration::Interface(interface))
            }
            _ => None,
        },
        _ => None,
    })
}

/// Maps a member type onto a prop kind. `None` means the type is only
/// `undefined` or `null`.
fn prop_kind_for_type(ty: &TSType<'_>) -> Option<PropKind> {
    let mut kinds = Vec::new();
    collect_union_kinds(ty, &mut kinds);
    let first = *kinds.first()?;
    if kinds.iter().all(|kind| *kind == first) {
        Some(first)
    } else {
        // Mixed primitive unions cannot reflect losslessly; keep them
        // property-only rather than degrading to string coercion.
        Some(PropKind::Rich)
    }
}

fn collect_union_kinds(ty: &TSType<'_>, kinds: &mut Vec<PropKind>) {
    let kind = match ty {
        TSType::TSUnionType(union) => {
            for part in &union.types {
                collect_union_kinds(part, kinds);
            }
            return;
        }
        TSType::TSParenthesizedType(parenthesized) => {
            collect_union_kinds(&parenthesized.type_annotation, kinds);
            return;
        }
        TSType::TSUndefinedKeyword(_) | TSType::TSNullKeyword(_) => return,
        TSType::TSBooleanKeyword(_) => PropKind::Boolean,
        TSType::TSNumberKeyword(_) => PropKind::Number,
        TSType::TSStringKeyword(_) | TSType::TSTemplateLiteralType(_) => PropKind::String,
        TSType::TSLiteralType(literal) => match &literal.literal {
            TSLiteral::BooleanLiteral(_) => PropKind::Boolean,
            TSLiteral::NumericLiteral(_) => PropKind::Number,
            TSLiteral::UnaryExpression(unary)
                if matches!(unary.argument, Expression::NumericLiteral(_)) =>
            {
                PropKind::Number
            }
            TSLiteral::StringLiteral(_) | TSLiteral::TemplateLiteral(_) => PropKind::String,
            TSLiteral::BigIntLiteral(_) | TSLiteral::UnaryExpression(_) => PropKind::Rich,
        },
        _ => PropKind::Rich,
    };
    kinds.push(kind);
}
