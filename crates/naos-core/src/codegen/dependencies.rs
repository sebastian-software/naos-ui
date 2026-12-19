//! Reactive dependency analysis: which state, prop and computed sources an
//! authored expression or effect body reads, so generated updates and effects
//! rerun only when one of them changes.

use std::collections::BTreeSet;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrowFunctionExpression, BlockStatement, CallExpression, FormalParameters, Function,
    IdentifierReference, VariableDeclarator,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::{ParseOptions, Parser};
use oxc_span::{GetSpan, SourceType};
use oxc_syntax::scope::ScopeFlags;

use super::ReactiveDependencies;
use crate::model::ComponentModule;

pub(super) fn expression_dependencies(
    expression: &str,
    module: &ComponentModule,
) -> ReactiveDependencies {
    DependencyContext {
        module,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IncludeSources,
    }
    .dependencies_for_expression(expression)
}

pub(super) fn expression_dependencies_without_keyed_selectors(
    expression: &str,
    module: &ComponentModule,
) -> ReactiveDependencies {
    DependencyContext {
        module,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IgnoreSources,
    }
    .dependencies_for_expression(expression)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum KeyedSelectorDependencyMode {
    IncludeSources,
    IgnoreSources,
}

struct DependencyContext<'a> {
    module: &'a ComponentModule,
    visiting_computed: BTreeSet<String>,
    keyed_selector_mode: KeyedSelectorDependencyMode,
}

impl<'a> DependencyContext<'a> {
    fn dependencies_for_expression(&mut self, expression: &str) -> ReactiveDependencies {
        let mut sources = BTreeSet::new();
        let mut unknown = false;

        let Some(identifier_uses) = identifier_uses(expression) else {
            return ReactiveDependencies::Unknown;
        };
        for identifier in identifier_uses {
            if self
                .module
                .props
                .iter()
                .any(|prop| prop.local_name == identifier.name)
            {
                sources.insert(identifier.name);
                continue;
            }
            if identifier.is_call
                && self
                    .module
                    .states
                    .iter()
                    .any(|state| state.local_name == identifier.name)
            {
                sources.insert(identifier.name);
                continue;
            }
            if identifier.is_call
                && self
                    .module
                    .computed
                    .iter()
                    .any(|computed| computed.local_name == identifier.name)
            {
                match self.dependencies_for_computed(&identifier.name) {
                    ReactiveDependencies::Known(computed_sources) => {
                        sources.extend(computed_sources);
                    }
                    ReactiveDependencies::Unknown => unknown = true,
                }
                continue;
            }
            if identifier.is_call
                && let Some(selector) = self
                    .module
                    .keyed_selectors
                    .iter()
                    .find(|selector| selector.local_name == identifier.name)
            {
                if self.keyed_selector_mode == KeyedSelectorDependencyMode::IncludeSources {
                    sources.insert(selector.source_name.clone());
                }
                continue;
            }
            // `clx()` from @naos-ui/core is pure: it reads only its arguments,
            // whose own reads are collected by the same walk.
            if identifier.is_call
                && self.module.clx_local.as_deref() == Some(identifier.name.as_str())
            {
                continue;
            }
            if identifier.is_call && !is_allowed_dependency_call(&identifier.name) {
                unknown = true;
            }
        }

        if unknown {
            ReactiveDependencies::Unknown
        } else {
            ReactiveDependencies::Known(sources)
        }
    }

    fn dependencies_for_computed(&mut self, name: &str) -> ReactiveDependencies {
        if !self.visiting_computed.insert(name.to_owned()) {
            return ReactiveDependencies::Unknown;
        }
        let Some(computed) = self
            .module
            .computed
            .iter()
            .find(|computed| computed.local_name == name)
        else {
            self.visiting_computed.remove(name);
            return ReactiveDependencies::Unknown;
        };
        let dependencies = self.dependencies_for_expression(&computed.expression);
        self.visiting_computed.remove(name);
        dependencies
    }
}

pub(super) struct IdentifierUse {
    pub(super) name: String,
    pub(super) is_call: bool,
}

pub(super) fn identifier_uses(source: &str) -> Option<Vec<IdentifierUse>> {
    let allocator = Allocator::default();
    let mut visitor = DependencyVisitor::default();
    if let Ok(expression) = Parser::new(&allocator, source, SourceType::tsx()).parse_expression() {
        // `parse_expression` stops after the first expression. Statement
        // sources such as effect bodies (`a(); b = c();`) must be read whole,
        // so anything that is not one complete expression parses as a body.
        if source[expression.span().end as usize..].trim().is_empty() {
            visitor.visit_expression(&expression);
            return Some(visitor.identifiers);
        }
    }

    // Effect bodies are function bodies: they may `return` a cleanup.
    let parsed = Parser::new(&allocator, source, SourceType::tsx())
        .with_options(ParseOptions {
            allow_return_outside_function: true,
            ..ParseOptions::default()
        })
        .parse();
    if !parsed.errors.is_empty() {
        return None;
    }
    visitor.visit_program(&parsed.program);
    Some(visitor.identifiers)
}

#[derive(Default)]
struct DependencyVisitor {
    identifiers: Vec<IdentifierUse>,
    scopes: Vec<BTreeSet<String>>,
}

impl DependencyVisitor {
    fn is_shadowed(&self, name: &str) -> bool {
        self.scopes.iter().rev().any(|scope| scope.contains(name))
    }

    fn push_bindings<I>(&mut self, bindings: I)
    where
        I: IntoIterator<Item = String>,
    {
        self.scopes.push(bindings.into_iter().collect());
    }

    fn record(&mut self, name: &str, is_call: bool) {
        if !self.is_shadowed(name) {
            self.identifiers.push(IdentifierUse {
                name: name.to_owned(),
                is_call,
            });
        }
    }
}

impl<'a> Visit<'a> for DependencyVisitor {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        self.record(identifier.name.as_str(), false);
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Some(identifier) = call.callee.get_identifier_reference() {
            self.record(identifier.name.as_str(), true);
        }
        walk::walk_call_expression(self, call);
    }

    fn visit_arrow_function_expression(&mut self, function: &ArrowFunctionExpression<'a>) {
        self.push_bindings(parameter_bindings(&function.params));
        walk::walk_arrow_function_expression(self, function);
        self.scopes.pop();
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        let mut bindings = parameter_bindings(&function.params);
        if let Some(identifier) = &function.id {
            bindings.push(identifier.name.to_string());
        }
        self.push_bindings(bindings);
        walk::walk_function(self, function, flags);
        self.scopes.pop();
    }

    fn visit_block_statement(&mut self, statement: &BlockStatement<'a>) {
        self.push_bindings(std::iter::empty());
        walk::walk_block_statement(self, statement);
        self.scopes.pop();
    }

    fn visit_variable_declarator(&mut self, declarator: &VariableDeclarator<'a>) {
        if let Some(scope) = self.scopes.last_mut() {
            scope.extend(
                declarator
                    .id
                    .get_binding_identifiers()
                    .into_iter()
                    .map(|identifier| identifier.name.to_string()),
            );
        }
        walk::walk_variable_declarator(self, declarator);
    }
}

fn parameter_bindings(parameters: &FormalParameters<'_>) -> Vec<String> {
    parameters
        .items
        .iter()
        .flat_map(|parameter| parameter.pattern.get_binding_identifiers())
        .map(|identifier| identifier.name.to_string())
        .chain(
            parameters
                .rest
                .iter()
                .flat_map(|rest| rest.rest.argument.get_binding_identifiers())
                .map(|identifier| identifier.name.to_string()),
        )
        .collect()
}

fn is_allowed_dependency_call(name: &str) -> bool {
    matches!(
        name,
        "String"
            | "Number"
            | "Boolean"
            | "BigInt"
            | "Symbol"
            | "Array"
            | "Object"
            | "Date"
            | "RegExp"
            | "Set"
            | "Map"
            | "WeakSet"
            | "WeakMap"
            | "Promise"
            | "encodeURI"
            | "encodeURIComponent"
            | "decodeURI"
            | "decodeURIComponent"
            | "isFinite"
            | "isNaN"
            | "parseFloat"
            | "parseInt"
            | "host"
    )
}
