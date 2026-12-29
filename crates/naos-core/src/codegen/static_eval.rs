//! Static evaluation of template expressions for Declarative Shadow DOM
//! prerendering.
//!
//! The prerenderer knows prop values and initial state, so it evaluates the
//! JavaScript subset that templates use for those values: literals, names,
//! zero-argument accessor calls, `!`, `+`, `-`, `||`, `&&`, `??`, ternaries,
//! template literals, arrays and objects. The source is parsed with OXC and
//! evaluated with JavaScript semantics. Anything else evaluates to `None`, and
//! the prerenderer leaves the value out; hydration writes it on the client.

use std::fmt::{self, Write as _};

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrayExpressionElement, BinaryOperator, Expression, LogicalOperator, ObjectPropertyKind,
    PropertyKey, TemplateLiteral, UnaryOperator,
};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};

use super::StaticEvaluationContext;
use crate::ast::AstMetadata;

/// Pre-lowered static expression tree extracted during the single initial OXC
/// parse, avoiding re-parsing expressions during Declarative Shadow DOM
/// prerendering.
#[derive(Debug, Clone)]
pub(crate) enum StaticExpr {
    /// Any expression outside the statically evaluable subset; evaluates to
    /// `None` only when actually reached (so short-circuiting works).
    Dynamic,
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    TemplateLiteral {
        quasis: Vec<String>,
        expressions: Vec<StaticExpr>,
    },
    Identifier(String),
    ZeroArgCall(String),
    Unary {
        operator: StaticUnaryOp,
        argument: Box<StaticExpr>,
    },
    Logical {
        operator: StaticLogicalOp,
        left: Box<StaticExpr>,
        right: Box<StaticExpr>,
    },
    Conditional {
        test: Box<StaticExpr>,
        consequent: Box<StaticExpr>,
        alternate: Box<StaticExpr>,
    },
    Add {
        left: Box<StaticExpr>,
        right: Box<StaticExpr>,
    },
    Array(Vec<StaticExpr>),
    Object(Vec<(String, StaticExpr)>),
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum StaticUnaryOp {
    Not,
    Neg,
    Plus,
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum StaticLogicalOp {
    Or,
    And,
    Coalesce,
}

/// Lowers an already-parsed OXC [`Expression`] into a [`StaticExpr`], returning
/// `None` when the top-level expression cannot possibly evaluate statically.
pub(crate) fn lower_static_expr(expression: &Expression<'_>) -> Option<StaticExpr> {
    let lowered = lower_static_expr_node(expression);
    (!matches!(lowered, StaticExpr::Dynamic)).then_some(lowered)
}

fn lower_static_expr_node(expression: &Expression<'_>) -> StaticExpr {
    match expression {
        Expression::ParenthesizedExpression(inner) => lower_static_expr_node(&inner.expression),
        Expression::TSAsExpression(inner) => lower_static_expr_node(&inner.expression),
        Expression::TSSatisfiesExpression(inner) => lower_static_expr_node(&inner.expression),
        Expression::TSNonNullExpression(inner) => lower_static_expr_node(&inner.expression),
        Expression::TSTypeAssertion(inner) => lower_static_expr_node(&inner.expression),
        Expression::BooleanLiteral(literal) => StaticExpr::Bool(literal.value),
        Expression::NullLiteral(_) => StaticExpr::Null,
        Expression::NumericLiteral(literal) => StaticExpr::Number(literal.value),
        Expression::StringLiteral(literal) => {
            let Some(value) = literal.value.as_str() else {
                return StaticExpr::Dynamic;
            };
            StaticExpr::String(value.to_owned())
        }
        Expression::TemplateLiteral(template) => {
            let mut quasis = Vec::with_capacity(template.quasis.len());
            for quasi in &template.quasis {
                let Some(cooked) = quasi.value.cooked.and_then(|cooked| cooked.as_str()) else {
                    return StaticExpr::Dynamic;
                };
                quasis.push(cooked.to_owned());
            }
            let expressions = template
                .expressions
                .iter()
                .map(lower_static_expr_node)
                .collect();
            StaticExpr::TemplateLiteral {
                quasis,
                expressions,
            }
        }
        Expression::Identifier(identifier) => {
            StaticExpr::Identifier(identifier.name.as_str().to_owned())
        }
        Expression::CallExpression(call) => {
            if call.optional || !call.arguments.is_empty() || call.type_arguments.is_some() {
                return StaticExpr::Dynamic;
            }
            let Expression::Identifier(callee) = &call.callee else {
                return StaticExpr::Dynamic;
            };
            StaticExpr::ZeroArgCall(callee.name.as_str().to_owned())
        }
        Expression::UnaryExpression(unary) => {
            let operator = match unary.operator {
                UnaryOperator::LogicalNot => StaticUnaryOp::Not,
                UnaryOperator::UnaryNegation => StaticUnaryOp::Neg,
                UnaryOperator::UnaryPlus => StaticUnaryOp::Plus,
                _ => return StaticExpr::Dynamic,
            };
            StaticExpr::Unary {
                operator,
                argument: Box::new(lower_static_expr_node(&unary.argument)),
            }
        }
        Expression::LogicalExpression(logical) => {
            let operator = match logical.operator {
                LogicalOperator::Or => StaticLogicalOp::Or,
                LogicalOperator::And => StaticLogicalOp::And,
                LogicalOperator::Coalesce => StaticLogicalOp::Coalesce,
            };
            StaticExpr::Logical {
                operator,
                left: Box::new(lower_static_expr_node(&logical.left)),
                right: Box::new(lower_static_expr_node(&logical.right)),
            }
        }
        Expression::ConditionalExpression(conditional) => StaticExpr::Conditional {
            test: Box::new(lower_static_expr_node(&conditional.test)),
            consequent: Box::new(lower_static_expr_node(&conditional.consequent)),
            alternate: Box::new(lower_static_expr_node(&conditional.alternate)),
        },
        Expression::BinaryExpression(binary) if binary.operator == BinaryOperator::Addition => {
            StaticExpr::Add {
                left: Box::new(lower_static_expr_node(&binary.left)),
                right: Box::new(lower_static_expr_node(&binary.right)),
            }
        }
        Expression::ArrayExpression(array) => {
            let mut elements = Vec::with_capacity(array.elements.len());
            for element in &array.elements {
                if matches!(
                    element,
                    ArrayExpressionElement::SpreadElement(_) | ArrayExpressionElement::Elision(_)
                ) {
                    return StaticExpr::Dynamic;
                }
                let Some(expression) = element.as_expression() else {
                    return StaticExpr::Dynamic;
                };
                elements.push(lower_static_expr_node(expression));
            }
            StaticExpr::Array(elements)
        }
        Expression::ObjectExpression(object) => {
            let mut properties = Vec::with_capacity(object.properties.len());
            for property in &object.properties {
                let ObjectPropertyKind::ObjectProperty(property) = property else {
                    return StaticExpr::Dynamic;
                };
                if property.key.is_computed() {
                    return StaticExpr::Dynamic;
                }
                let key = match &property.key {
                    PropertyKey::StaticIdentifier(identifier) => {
                        identifier.name.as_str().to_owned()
                    }
                    PropertyKey::StaticStringLiteral(literal) => {
                        let Some(value) = literal.value.as_str() else {
                            return StaticExpr::Dynamic;
                        };
                        value.to_owned()
                    }
                    PropertyKey::StaticNumericLiteral(literal) => {
                        js_number_to_string(literal.value)
                    }
                    _ => return StaticExpr::Dynamic,
                };
                properties.push((key, lower_static_expr_node(&property.value)));
            }
            StaticExpr::Object(properties)
        }
        _ => StaticExpr::Dynamic,
    }
}

fn evaluate_static_expr(
    expr: &StaticExpr,
    context: &StaticEvaluationContext,
) -> Option<StaticValue> {
    match expr {
        StaticExpr::Dynamic => None,
        StaticExpr::Null => Some(StaticValue::Null),
        StaticExpr::Bool(value) => Some(StaticValue::Bool(*value)),
        StaticExpr::Number(value) => Some(StaticValue::Number(*value)),
        StaticExpr::String(value) => Some(StaticValue::String(value.clone())),
        StaticExpr::TemplateLiteral {
            quasis,
            expressions,
        } => {
            let mut output = String::new();
            for (index, quasi) in quasis.iter().enumerate() {
                output.push_str(quasi);
                if let Some(expression) = expressions.get(index) {
                    let value = evaluate_static_expr(expression, context)?;
                    if value == StaticValue::Null {
                        return None;
                    }
                    value.write_text(&mut output);
                }
            }
            Some(StaticValue::String(output))
        }
        StaticExpr::Identifier(name) => {
            context
                .values
                .get(name.as_str())
                .cloned()
                .or(match name.as_str() {
                    "undefined" => Some(StaticValue::Null),
                    "Infinity" => Some(StaticValue::Number(f64::INFINITY)),
                    "NaN" => Some(StaticValue::Number(f64::NAN)),
                    _ => None,
                })
        }
        StaticExpr::ZeroArgCall(name) => context.values.get(name.as_str()).cloned(),
        StaticExpr::Unary { operator, argument } => {
            let argument = evaluate_static_expr(argument, context)?;
            match operator {
                StaticUnaryOp::Not => Some(StaticValue::Bool(!argument.is_truthy())),
                StaticUnaryOp::Neg => argument.to_number().map(|n| StaticValue::Number(-n)),
                StaticUnaryOp::Plus => argument.to_number().map(StaticValue::Number),
            }
        }
        StaticExpr::Logical {
            operator,
            left,
            right,
        } => {
            let left = evaluate_static_expr(left, context)?;
            let use_left = match operator {
                StaticLogicalOp::Or => left.is_truthy(),
                StaticLogicalOp::And => !left.is_truthy(),
                StaticLogicalOp::Coalesce => left != StaticValue::Null,
            };
            if use_left {
                Some(left)
            } else {
                evaluate_static_expr(right, context)
            }
        }
        StaticExpr::Conditional {
            test,
            consequent,
            alternate,
        } => {
            if evaluate_static_expr(test, context)?.is_truthy() {
                evaluate_static_expr(consequent, context)
            } else {
                evaluate_static_expr(alternate, context)
            }
        }
        StaticExpr::Add { left, right } => {
            let left = evaluate_static_expr(left, context)?;
            let right = evaluate_static_expr(right, context)?;
            add(&left, &right)
        }
        StaticExpr::Array(elements) => {
            let mut values = Vec::with_capacity(elements.len());
            for element in elements {
                values.push(evaluate_static_expr(element, context)?);
            }
            Some(StaticValue::Array(values))
        }
        StaticExpr::Object(properties) => {
            let mut values: Vec<(String, StaticValue)> = Vec::new();
            for (key, value_expr) in properties {
                let value = evaluate_static_expr(value_expr, context)?;
                match values.iter_mut().find(|(existing, _)| existing == key) {
                    Some((_, existing)) => *existing = value,
                    None => values.push((key.clone(), value)),
                }
            }
            Some(StaticValue::Object(values))
        }
    }
}

/// Evaluates `expression` against the known prop and state values, using
/// pre-lowered AST metadata when available so DSD prerendering performs no
/// secondary OXC parses.
pub(super) fn evaluate_expression_with_metadata(
    expression: &str,
    context: &StaticEvaluationContext,
    metadata: Option<&AstMetadata>,
) -> Option<StaticValue> {
    let source = expression.trim();
    if source.is_empty() {
        return None;
    }
    match source {
        "\"\"" | "''" => return Some(StaticValue::String(String::new())),
        "false" => return Some(StaticValue::Bool(false)),
        "true" => return Some(StaticValue::Bool(true)),
        "0" => return Some(StaticValue::Number(0.0)),
        "null" | "undefined" => return Some(StaticValue::Null),
        _ => {}
    }
    if let Some(entry) = metadata.and_then(|meta| meta.static_exprs.get(source)) {
        return entry
            .as_ref()
            .and_then(|expr| evaluate_static_expr(expr, context));
    }
    evaluate_expression(source, context)
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum StaticValue {
    /// `null` or `undefined`. The two print differently in JavaScript, so
    /// operations that would print this value don't evaluate.
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<StaticValue>),
    /// Properties in insertion order, as JavaScript enumerates string keys.
    Object(Vec<(String, StaticValue)>),
}

impl StaticValue {
    pub(super) fn is_truthy(&self) -> bool {
        match self {
            Self::Null => false,
            Self::Bool(value) => *value,
            Self::Number(value) => *value != 0.0 && !value.is_nan(),
            Self::String(value) => !value.is_empty(),
            Self::Array(_) | Self::Object(_) => true,
        }
    }

    /// The text of a JSX child expression: like `childText()` on the client,
    /// `null`, `undefined` and booleans render nothing (#320).
    pub(super) fn to_child_text(&self) -> String {
        match self {
            Self::Null | Self::Bool(_) => String::new(),
            _ => self.to_text(),
        }
    }

    /// The text the client writes for this value: `String(value)`, except
    /// that `null` and `undefined` render nothing.
    pub(super) fn to_text(&self) -> String {
        let mut output = String::new();
        self.write_text(&mut output);
        output
    }

    fn write_text(&self, output: &mut String) {
        match self {
            Self::Null => {}
            Self::Bool(value) => output.push_str(if *value { "true" } else { "false" }),
            Self::Number(value) => output.push_str(&js_number_to_string(*value)),
            Self::String(value) => output.push_str(value),
            // `Array.prototype.join`: holes, `null` and `undefined` are empty.
            Self::Array(values) => {
                for (index, value) in values.iter().enumerate() {
                    if index > 0 {
                        output.push(',');
                    }
                    value.write_text(output);
                }
            }
            Self::Object(_) => output.push_str("[object Object]"),
        }
    }

    fn to_number(&self) -> Option<f64> {
        match self {
            Self::Bool(value) => Some(if *value { 1.0 } else { 0.0 }),
            Self::Number(value) => Some(*value),
            // `null` and `undefined` convert differently (0 and NaN); string
            // conversion has its own grammar. Neither is needed here.
            Self::Null | Self::String(_) | Self::Array(_) | Self::Object(_) => None,
        }
    }
}

/// Prerender props arrive as JSON. Objects keep the order of their keys, as
/// `JSON.parse()` does, so a style object such as
/// `{ "marginTop": "8px", "margin": 0 }` applies in the client's order;
/// `serde_json::Value` would sort the keys. A repeated key keeps its first
/// position and takes the last value.
impl<'de> Deserialize<'de> for StaticValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(StaticValueVisitor)
    }
}

struct StaticValueVisitor;

impl<'de> Visitor<'de> for StaticValueVisitor {
    type Value = StaticValue;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a JSON value")
    }

    fn visit_bool<E>(self, value: bool) -> Result<StaticValue, E> {
        Ok(StaticValue::Bool(value))
    }

    #[allow(clippy::cast_precision_loss)] // JSON.parse() rounds the same way.
    fn visit_i64<E>(self, value: i64) -> Result<StaticValue, E> {
        Ok(StaticValue::Number(value as f64))
    }

    #[allow(clippy::cast_precision_loss)] // JSON.parse() rounds the same way.
    fn visit_u64<E>(self, value: u64) -> Result<StaticValue, E> {
        Ok(StaticValue::Number(value as f64))
    }

    fn visit_f64<E>(self, value: f64) -> Result<StaticValue, E> {
        Ok(StaticValue::Number(value))
    }

    fn visit_str<E>(self, value: &str) -> Result<StaticValue, E> {
        Ok(StaticValue::String(value.to_owned()))
    }

    fn visit_string<E>(self, value: String) -> Result<StaticValue, E> {
        Ok(StaticValue::String(value))
    }

    fn visit_unit<E>(self) -> Result<StaticValue, E> {
        Ok(StaticValue::Null)
    }

    fn visit_none<E>(self) -> Result<StaticValue, E> {
        Ok(StaticValue::Null)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut sequence: A) -> Result<StaticValue, A::Error> {
        let mut values = Vec::new();
        while let Some(value) = sequence.next_element()? {
            values.push(value);
        }
        Ok(StaticValue::Array(values))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<StaticValue, A::Error> {
        let mut values: Vec<(String, StaticValue)> = Vec::new();
        while let Some((key, value)) = map.next_entry::<String, StaticValue>()? {
            match values.iter_mut().find(|(existing, _)| *existing == key) {
                Some((_, existing)) => *existing = value,
                None => values.push((key, value)),
            }
        }
        Ok(StaticValue::Object(values))
    }
}

/// Evaluates `expression` against the known prop and state values. `None`
/// means the value is not known before the client runs.
pub(super) fn evaluate_expression(
    expression: &str,
    context: &StaticEvaluationContext,
) -> Option<StaticValue> {
    let source = expression.trim();
    if source.is_empty() {
        return None;
    }
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::tsx())
        .parse_expression()
        .ok()?;
    // `parse_expression` stops after the first expression.
    if !source[parsed.span().end as usize..].trim().is_empty() {
        return None;
    }
    evaluate(&parsed, context)
}

fn evaluate(expression: &Expression<'_>, context: &StaticEvaluationContext) -> Option<StaticValue> {
    match expression {
        Expression::ParenthesizedExpression(inner) => evaluate(&inner.expression, context),
        Expression::TSAsExpression(inner) => evaluate(&inner.expression, context),
        Expression::TSSatisfiesExpression(inner) => evaluate(&inner.expression, context),
        Expression::TSNonNullExpression(inner) => evaluate(&inner.expression, context),
        Expression::TSTypeAssertion(inner) => evaluate(&inner.expression, context),
        Expression::BooleanLiteral(literal) => Some(StaticValue::Bool(literal.value)),
        Expression::NullLiteral(_) => Some(StaticValue::Null),
        Expression::NumericLiteral(literal) => Some(StaticValue::Number(literal.value)),
        Expression::StringLiteral(literal) => {
            Some(StaticValue::String(literal.value.as_str()?.to_owned()))
        }
        Expression::TemplateLiteral(template) => {
            evaluate_template_literal(template, context).map(StaticValue::String)
        }
        Expression::Identifier(identifier) => {
            let name = identifier.name.as_str();
            context.values.get(name).cloned().or(match name {
                "undefined" => Some(StaticValue::Null),
                "Infinity" => Some(StaticValue::Number(f64::INFINITY)),
                "NaN" => Some(StaticValue::Number(f64::NAN)),
                _ => None,
            })
        }
        // A state or computed accessor read, `count()`.
        Expression::CallExpression(call) => {
            if call.optional || !call.arguments.is_empty() || call.type_arguments.is_some() {
                return None;
            }
            let Expression::Identifier(callee) = &call.callee else {
                return None;
            };
            context.values.get(callee.name.as_str()).cloned()
        }
        Expression::UnaryExpression(unary) => {
            let argument = evaluate(&unary.argument, context)?;
            match unary.operator {
                UnaryOperator::LogicalNot => Some(StaticValue::Bool(!argument.is_truthy())),
                UnaryOperator::UnaryNegation => {
                    argument.to_number().map(|n| StaticValue::Number(-n))
                }
                UnaryOperator::UnaryPlus => argument.to_number().map(StaticValue::Number),
                _ => None,
            }
        }
        Expression::LogicalExpression(logical) => {
            let left = evaluate(&logical.left, context)?;
            let use_left = match logical.operator {
                LogicalOperator::Or => left.is_truthy(),
                LogicalOperator::And => !left.is_truthy(),
                LogicalOperator::Coalesce => left != StaticValue::Null,
            };
            if use_left {
                Some(left)
            } else {
                evaluate(&logical.right, context)
            }
        }
        Expression::ConditionalExpression(conditional) => {
            if evaluate(&conditional.test, context)?.is_truthy() {
                evaluate(&conditional.consequent, context)
            } else {
                evaluate(&conditional.alternate, context)
            }
        }
        Expression::BinaryExpression(binary) if binary.operator == BinaryOperator::Addition => {
            let left = evaluate(&binary.left, context)?;
            let right = evaluate(&binary.right, context)?;
            add(&left, &right)
        }
        Expression::ArrayExpression(array) => {
            let mut values = Vec::with_capacity(array.elements.len());
            for element in &array.elements {
                if matches!(
                    element,
                    ArrayExpressionElement::SpreadElement(_) | ArrayExpressionElement::Elision(_)
                ) {
                    return None;
                }
                values.push(evaluate(element.as_expression()?, context)?);
            }
            Some(StaticValue::Array(values))
        }
        Expression::ObjectExpression(object) => {
            let mut values: Vec<(String, StaticValue)> = Vec::new();
            for property in &object.properties {
                let ObjectPropertyKind::ObjectProperty(property) = property else {
                    return None;
                };
                if property.key.is_computed() {
                    return None;
                }
                let key = match &property.key {
                    PropertyKey::StaticIdentifier(identifier) => {
                        identifier.name.as_str().to_owned()
                    }
                    PropertyKey::StaticStringLiteral(literal) => literal.value.as_str()?.to_owned(),
                    PropertyKey::StaticNumericLiteral(literal) => {
                        js_number_to_string(literal.value)
                    }
                    _ => return None,
                };
                let value = evaluate(&property.value, context)?;
                // A repeated key keeps its first position and takes the last value.
                match values.iter_mut().find(|(existing, _)| *existing == key) {
                    Some((_, existing)) => *existing = value,
                    None => values.push((key, value)),
                }
            }
            Some(StaticValue::Object(values))
        }
        _ => None,
    }
}

/// JavaScript `+`: string concatenation when either side converts to a
/// string, numeric addition otherwise.
fn add(left: &StaticValue, right: &StaticValue) -> Option<StaticValue> {
    if *left == StaticValue::Null || *right == StaticValue::Null {
        return None;
    }
    let concatenates = |value: &StaticValue| {
        matches!(
            value,
            StaticValue::String(_) | StaticValue::Array(_) | StaticValue::Object(_)
        )
    };
    if concatenates(left) || concatenates(right) {
        let mut text = left.to_text();
        right.write_text(&mut text);
        return Some(StaticValue::String(text));
    }
    Some(StaticValue::Number(left.to_number()? + right.to_number()?))
}

fn evaluate_template_literal(
    template: &TemplateLiteral<'_>,
    context: &StaticEvaluationContext,
) -> Option<String> {
    let mut output = String::new();
    for (index, quasi) in template.quasis.iter().enumerate() {
        output.push_str(quasi.value.cooked?.as_str()?);
        if let Some(expression) = template.expressions.get(index) {
            let value = evaluate(expression, context)?;
            if value == StaticValue::Null {
                return None;
            }
            value.write_text(&mut output);
        }
    }
    Some(output)
}

/// `Number.prototype.toString()` for base 10 (ECMAScript Number::toString).
pub(super) fn js_number_to_string(value: f64) -> String {
    if value.is_nan() {
        return "NaN".to_owned();
    }
    if value == 0.0 {
        return "0".to_owned();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.to_owned();
    }
    if value < 0.0 {
        return format!("-{}", js_number_to_string(-value));
    }
    // Rust prints the shortest digits that round-trip, as JavaScript does.
    let formatted = format!("{value:e}");
    let (mantissa, exponent) = formatted.split_once('e').unwrap_or((&formatted, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let exponent: i32 = exponent.parse().unwrap_or(0);
    let k = i32::try_from(digits.len()).unwrap_or(i32::MAX);
    let n = exponent + 1;
    let mut output = String::new();
    if k <= n && n <= 21 {
        output.push_str(&digits);
        output.push_str(&"0".repeat(usize::try_from(n - k).unwrap_or(0)));
    } else if 0 < n && n <= 21 {
        let split = usize::try_from(n).unwrap_or(0);
        output.push_str(&digits[..split]);
        output.push('.');
        output.push_str(&digits[split..]);
    } else if -6 < n && n <= 0 {
        output.push_str("0.");
        output.push_str(&"0".repeat(usize::try_from(-n).unwrap_or(0)));
        output.push_str(&digits);
    } else {
        output.push_str(&digits[..1]);
        if k > 1 {
            output.push('.');
            output.push_str(&digits[1..]);
        }
        let _ = write!(
            output,
            "e{}{}",
            if n > 0 { '+' } else { '-' },
            (n - 1).abs()
        );
    }
    output
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    fn context(values: &[(&str, StaticValue)]) -> StaticEvaluationContext {
        StaticEvaluationContext {
            values: values
                .iter()
                .map(|(name, value)| ((*name).to_owned(), value.clone()))
                .collect::<BTreeMap<_, _>>(),
        }
    }

    fn text(expression: &str, context: &StaticEvaluationContext) -> Option<String> {
        evaluate_expression(expression, context).map(|value| value.to_text())
    }

    #[test]
    fn string_concatenation_evaluates_instead_of_printing_source() {
        let context = context(&[
            ("name", StaticValue::String("Ada".to_owned())),
            ("count", StaticValue::Number(2.0)),
        ]);
        assert_eq!(
            text(r#""Hi " + name + "!""#, &context).as_deref(),
            Some("Hi Ada!")
        );
        assert_eq!(text("'a' + 'b'", &context).as_deref(), Some("ab"));
        assert_eq!(
            text(r#""Total: " + count() + " items""#, &context).as_deref(),
            Some("Total: 2 items")
        );
        // Left to right: numbers add before the string joins.
        assert_eq!(
            text(r#"count() + 1 + "x""#, &context).as_deref(),
            Some("3x")
        );
        assert_eq!(
            text(r#""x" + count() + 1"#, &context).as_deref(),
            Some("x21")
        );
        assert_eq!(text("-count() + 0.5", &context).as_deref(), Some("-1.5"));
    }

    #[test]
    fn unknown_operands_make_the_whole_expression_unknown() {
        let context = context(&[("name", StaticValue::String("Ada".to_owned()))]);
        for expression in [
            r#""Hi " + missing + "!""#,
            r#""Hi " + name.toUpperCase()"#,
            r#""a" + null"#,
            r#""a" + undefined"#,
            r#"`a${null}`"#,
            r#""a" - "b""#,
            r#""a" + "b"; alert(1)"#,
            r#""a" + "b" + "#,
        ] {
            assert_eq!(text(expression, &context), None, "{expression}");
        }
    }

    #[test]
    fn quoted_looking_sources_are_parsed_not_sliced() {
        let context = StaticEvaluationContext::default();
        assert_eq!(text(r#""a" + "b""#, &context).as_deref(), Some("ab"));
        assert_eq!(text(r#""a\"b""#, &context).as_deref(), Some("a\"b"));
        assert_eq!(text(r"'\u0041\n'", &context).as_deref(), Some("A\n"));
    }

    #[test]
    fn values_print_like_javascript_string_conversion() {
        let context = StaticEvaluationContext::default();
        assert_eq!(
            text("[1, [2, null], true]", &context).as_deref(),
            Some("1,2,,true")
        );
        assert_eq!(
            text("{ a: 1 }", &context).as_deref(),
            Some("[object Object]")
        );
        assert_eq!(text("`n=${1e3}`", &context).as_deref(), Some("n=1000"));
        assert_eq!(text("1.50", &context).as_deref(), Some("1.5"));
        assert_eq!(text("0x10", &context).as_deref(), Some("16"));
        assert_eq!(text("1 + true", &context).as_deref(), Some("2"));
        // Global number names, as in `min = -Infinity` prop defaults.
        assert_eq!(text("-Infinity", &context).as_deref(), Some("-Infinity"));
        assert_eq!(text("Infinity", &context).as_deref(), Some("Infinity"));
        assert_eq!(text("NaN", &context).as_deref(), Some("NaN"));
    }

    #[test]
    fn object_literals_keep_insertion_order() {
        let value = evaluate_expression(
            "{ marginTop: '4px', margin: 0, marginTop: '8px' }",
            &StaticEvaluationContext::default(),
        );
        assert_eq!(
            value,
            Some(StaticValue::Object(vec![
                (
                    "marginTop".to_owned(),
                    StaticValue::String("8px".to_owned())
                ),
                ("margin".to_owned(), StaticValue::Number(0.0)),
            ]))
        );
    }

    #[test]
    fn json_objects_keep_their_key_order() {
        let value: StaticValue = serde_json::from_str(
            r#"{"marginTop":"8px","margin":0,"list":[1,null,true],"marginTop":"4px"}"#,
        )
        .expect("valid JSON");
        assert_eq!(
            value,
            StaticValue::Object(vec![
                (
                    "marginTop".to_owned(),
                    StaticValue::String("4px".to_owned())
                ),
                ("margin".to_owned(), StaticValue::Number(0.0)),
                (
                    "list".to_owned(),
                    StaticValue::Array(vec![
                        StaticValue::Number(1.0),
                        StaticValue::Null,
                        StaticValue::Bool(true)
                    ])
                ),
            ])
        );
    }

    #[test]
    fn logical_and_conditional_operators_follow_javascript() {
        let context = context(&[
            ("empty", StaticValue::String(String::new())),
            ("none", StaticValue::Null),
        ]);
        assert_eq!(text("empty || 'x'", &context).as_deref(), Some("x"));
        assert_eq!(text("empty ?? 'x'", &context).as_deref(), Some(""));
        assert_eq!(text("none ?? 'x'", &context).as_deref(), Some("x"));
        assert_eq!(text("empty && 'x'", &context).as_deref(), Some(""));
        assert_eq!(
            text("!empty ? 'yes' : 'no'", &context).as_deref(),
            Some("yes")
        );
        assert_eq!(
            text("(empty as string) || 'y'", &context).as_deref(),
            Some("y")
        );
    }

    #[test]
    fn numbers_print_like_javascript() {
        for (value, expected) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-2.5, "-2.5"),
            (0.1 + 0.2, "0.30000000000000004"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (1e21, "1e+21"),
            (1.5e-7, "1.5e-7"),
            (0.000_001, "0.000001"),
            (f64::NAN, "NaN"),
            (f64::NEG_INFINITY, "-Infinity"),
        ] {
            assert_eq!(js_number_to_string(value), expected, "{value}");
        }
    }
}
