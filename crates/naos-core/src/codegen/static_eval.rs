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
    PropertyKey, PropertyKind, TemplateLiteral, UnaryOperator,
};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};

use super::StaticEvaluationContext;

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
            Some(StaticValue::String(literal.value.as_str().to_owned()))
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
                if property.computed || property.method || property.kind != PropertyKind::Init {
                    return None;
                }
                let key = match &property.key {
                    PropertyKey::StaticIdentifier(identifier) => {
                        identifier.name.as_str().to_owned()
                    }
                    PropertyKey::StringLiteral(literal) => literal.value.as_str().to_owned(),
                    PropertyKey::NumericLiteral(literal) => js_number_to_string(literal.value),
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
        output.push_str(quasi.value.cooked.as_ref()?.as_str());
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
