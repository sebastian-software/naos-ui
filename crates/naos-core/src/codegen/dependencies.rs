//! Reactive dependency analysis: which state, prop and computed sources an
//! authored expression or effect body reads, so generated updates and effects
//! rerun only when one of them changes.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Argument, ArrowFunctionExpression, AssignmentTargetPropertyIdentifier, BlockStatement,
    CallExpression, CatchClause, ComputedMemberExpression, Expression, ForInStatement,
    ForOfStatement, ForStatement, FormalParameters, Function, IdentifierReference, NewExpression,
    PrivateFieldExpression, Program, ReturnStatement, SimpleAssignmentTarget, Statement,
    StaticBlock, StaticMemberExpression, SwitchStatement, TaggedTemplateExpression,
    VariableDeclarator,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::{ParseOptions, Parser};
use oxc_span::{GetSpan, SourceType};
use oxc_syntax::scope::ScopeFlags;

use super::ReactiveDependencies;
use crate::ast::AstMetadata;
use crate::model::ComponentModule;

/// Resolved computed dependencies, shared by every expression of one
/// transform. A computed is analyzed once instead of once per read, which
/// keeps chains of computeds that read each other linear (#366).
#[derive(Default)]
pub(super) struct DependencyCache {
    computed: RefCell<BTreeMap<(String, KeyedSelectorDependencyMode), ReactiveDependencies>>,
}

pub(super) fn expression_dependencies(
    expression: &str,
    module: &ComponentModule,
    cache: &DependencyCache,
    metadata: Option<&AstMetadata>,
) -> ReactiveDependencies {
    DependencyContext {
        module,
        cache,
        metadata,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IncludeSources,
    }
    .dependencies_for_expression(expression)
}

pub(super) fn expression_dependencies_without_keyed_selectors(
    expression: &str,
    module: &ComponentModule,
    cache: &DependencyCache,
    metadata: Option<&AstMetadata>,
) -> ReactiveDependencies {
    DependencyContext {
        module,
        cache,
        metadata,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IgnoreSources,
    }
    .dependencies_for_expression(expression)
}

/// Computes the transitive reactive dependencies of a single `computed()`
/// declaration, reusing `cache` across the whole module transform.
pub(super) fn computed_dependencies(
    name: &str,
    module: &ComponentModule,
    cache: &DependencyCache,
    metadata: Option<&AstMetadata>,
) -> ReactiveDependencies {
    DependencyContext {
        module,
        cache,
        metadata,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IncludeSources,
    }
    .dependencies_for_computed(name)
}

/// Returns whether `expression` contains a free reference to any identifier in
/// `names`, or `None` if the expression could not be parsed.
pub(super) fn expression_uses_any_identifier(
    expression: &str,
    names: &[&str],
    metadata: Option<&AstMetadata>,
) -> Option<bool> {
    if let Some(uses) = metadata.and_then(|meta| {
        meta.identifier_uses
            .get(expression)
            .or_else(|| meta.identifier_uses.get(expression.trim()))
    }) {
        return Some(uses.iter().any(|id| names.contains(&id.name.as_str())));
    }
    let uses = identifier_uses(expression)?;
    Some(uses.iter().any(|id| names.contains(&id.name.as_str())))
}

pub(super) fn effect_dependencies<'b>(
    callback: &'b str,
    module: &ComponentModule,
    cache: &DependencyCache,
    metadata: Option<&AstMetadata>,
    fallback_body: impl FnOnce(&'b str) -> &'b str,
) -> ReactiveDependencies {
    let mut ctx = DependencyContext {
        module,
        cache,
        metadata,
        visiting_computed: BTreeSet::new(),
        keyed_selector_mode: KeyedSelectorDependencyMode::IncludeSources,
    };
    if let Some(uses) = metadata.and_then(|meta| meta.effect_identifier_uses.get(callback)) {
        return ctx.dependencies_from_uses(uses);
    }
    ctx.dependencies_for_expression(fallback_body(callback))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum KeyedSelectorDependencyMode {
    IncludeSources,
    IgnoreSources,
}

struct DependencyContext<'a> {
    module: &'a ComponentModule,
    cache: &'a DependencyCache,
    metadata: Option<&'a AstMetadata>,
    visiting_computed: BTreeSet<String>,
    keyed_selector_mode: KeyedSelectorDependencyMode,
}

impl<'a> DependencyContext<'a> {
    fn dependencies_for_expression(&mut self, expression: &str) -> ReactiveDependencies {
        if let Some(uses) = self.metadata.and_then(|meta| {
            meta.identifier_uses
                .get(expression)
                .or_else(|| meta.identifier_uses.get(expression.trim()))
        }) {
            return self.dependencies_from_uses(uses);
        }
        let Some(identifier_uses) = identifier_uses(expression) else {
            return ReactiveDependencies::Unknown;
        };
        self.dependencies_from_uses(&identifier_uses)
    }

    fn dependencies_from_uses(
        &mut self,
        identifier_uses: &[IdentifierUse],
    ) -> ReactiveDependencies {
        let mut sources = BTreeSet::new();
        let mut unknown = false;

        for identifier in identifier_uses {
            if identifier.is_local_call {
                // A local bound to some other value may alias any function.
                unknown |= !identifier.is_deferred && !identifier.is_pure_call;
                continue;
            }
            if identifier.is_deferred {
                self.add_deferred_dependencies(identifier, &mut sources, &mut unknown);
                continue;
            }
            // A call reads the accessor now. An uncalled reference such as
            // `helper(count)` or `[count].map(...)` hands the accessor to code
            // that may call it, so it reads it too (#321). Only member access
            // (`count.set(...)`) uses the accessor's own API without reading.
            let reads = identifier.is_call || !identifier.is_member_object;
            if self
                .module
                .props
                .iter()
                .any(|prop| prop.local_name == identifier.name)
            {
                sources.insert(identifier.name.clone());
                continue;
            }
            if self
                .module
                .states
                .iter()
                .any(|state| state.local_name == identifier.name)
            {
                if reads {
                    sources.insert(identifier.name.clone());
                }
                continue;
            }
            if self
                .module
                .computed
                .iter()
                .any(|computed| computed.local_name == identifier.name)
            {
                if reads {
                    match self.dependencies_for_computed(&identifier.name) {
                        ReactiveDependencies::Known(computed_sources) => {
                            sources.extend(computed_sources);
                        }
                        ReactiveDependencies::Unknown => unknown = true,
                    }
                }
                continue;
            }
            if let Some(selector) = self
                .module
                .keyed_selectors
                .iter()
                .find(|selector| selector.local_name == identifier.name)
            {
                // Row bindings narrow only direct `isSelected(key)` calls; a
                // selector passed along reads its source like any accessor.
                if (identifier.is_call
                    && self.keyed_selector_mode == KeyedSelectorDependencyMode::IncludeSources)
                    || (reads && !identifier.is_call)
                {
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
            // `/* @__PURE__ */ helper(a())` is the author's promise that the
            // helper reads only its arguments; their reads are collected too.
            if identifier.is_call
                && !identifier.is_pure_call
                && !is_allowed_dependency_call(&identifier.name)
            {
                unknown = true;
            }
        }

        if unknown {
            ReactiveDependencies::Unknown
        } else {
            ReactiveDependencies::Known(sources)
        }
    }

    /// Code that runs later reads state through live accessors, but sees the
    /// prop values (and computed closures over them) of the effect run that
    /// created it. Only those props make the enclosing code re-run.
    fn add_deferred_dependencies(
        &mut self,
        identifier: &IdentifierUse,
        sources: &mut BTreeSet<String>,
        unknown: &mut bool,
    ) {
        if self.is_prop(&identifier.name) {
            sources.insert(identifier.name.clone());
            return;
        }
        let reads = identifier.is_call || !identifier.is_member_object;
        if reads
            && self
                .module
                .computed
                .iter()
                .any(|computed| computed.local_name == identifier.name)
        {
            match self.dependencies_for_computed(&identifier.name) {
                ReactiveDependencies::Known(computed_sources) => {
                    for source in computed_sources {
                        if self.is_prop(&source) {
                            sources.insert(source);
                        }
                    }
                }
                ReactiveDependencies::Unknown => *unknown = true,
            }
        }
    }

    fn is_prop(&self, name: &str) -> bool {
        self.module.props.iter().any(|prop| prop.local_name == name)
    }

    fn dependencies_for_computed(&mut self, name: &str) -> ReactiveDependencies {
        let key = (name.to_owned(), self.keyed_selector_mode);
        if let Some(dependencies) = self.cache.computed.borrow().get(&key) {
            return dependencies.clone();
        }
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
        // A computed on a cycle resolves to `Unknown` from every entry point,
        // so caching a result reached through the cycle is still exact.
        self.cache
            .computed
            .borrow_mut()
            .insert(key, dependencies.clone());
        dependencies
    }
}

#[derive(Debug, Clone)]
pub(crate) struct IdentifierUse {
    pub(crate) name: String,
    /// `name(...)`: the reference is the callee.
    pub(crate) is_call: bool,
    /// `name.member` or `name[member]`: the reference is the object.
    pub(crate) is_member_object: bool,
    /// The reference sits in code that only runs later.
    pub(crate) is_deferred: bool,
    /// A call to a local binding that holds something other than a function
    /// defined in the source, such as an alias of an imported helper.
    pub(crate) is_local_call: bool,
    /// The call is annotated with `/* @__PURE__ */` or `/* #__PURE__ */` (#232).
    pub(crate) is_pure_call: bool,
}

/// Combines the uses of two occurrences of the same expression text. The text
/// does not include a leading annotation, so the occurrences can disagree; a
/// call then counts as pure only when every occurrence declares it.
pub(crate) fn merge_pure_calls(uses: &mut [IdentifierUse], other: &[IdentifierUse]) {
    for (index, identifier) in uses.iter_mut().enumerate() {
        identifier.is_pure_call &= other.get(index).is_some_and(|other| other.is_pure_call);
    }
}

/// Runs the dependency visitor directly on an already-parsed OXC [`Expression`].
pub(crate) fn identifier_uses_from_expression(expression: &Expression<'_>) -> Vec<IdentifierUse> {
    collect_uses_with(|visitor| visitor.visit_expression(expression))
}

/// Runs the dependency visitor directly on the statements of a parsed function
/// body (such as an `effect()` block body), scoped like a top-level `Program`.
pub(crate) fn identifier_uses_from_statements(statements: &[Statement<'_>]) -> Vec<IdentifierUse> {
    collect_uses_with(|visitor| {
        visitor.visit_scoped(|visitor| {
            for statement in statements {
                visitor.visit_statement(statement);
            }
        });
    })
}

/// Runs the dependency visitor directly on a slice of call [`Argument`]s
/// (such as `inspect(a, b, ...)`).
pub(crate) fn identifier_uses_from_arguments(arguments: &[Argument<'_>]) -> Vec<IdentifierUse> {
    collect_uses_with(|visitor| {
        for argument in arguments {
            visitor.visit_argument(argument);
        }
    })
}

fn collect_uses_with(mut walk_fn: impl FnMut(&mut DependencyVisitor)) -> Vec<IdentifierUse> {
    let mut references = DependencyVisitor::default();
    walk_fn(&mut references);
    let deferred_functions: BTreeSet<String> = references
        .deferred_references
        .difference(&references.other_references)
        .cloned()
        .collect();

    // When no local function is deferred and no local is reassigned, the
    // second pass would run with the exact same state as the first pass.
    if deferred_functions.is_empty() && references.reassigned.is_empty() {
        return references.identifiers;
    }

    let mut visitor = DependencyVisitor {
        deferred_functions,
        reassigned: references.reassigned,
        ..DependencyVisitor::default()
    };
    walk_fn(&mut visitor);
    visitor.identifiers
}

enum ParsedSource<'a> {
    Expression(Expression<'a>),
    Program(Program<'a>),
}

impl<'a> ParsedSource<'a> {
    fn visit(&self, visitor: &mut DependencyVisitor) {
        match self {
            Self::Expression(expression) => visitor.visit_expression(expression),
            Self::Program(program) => visitor.visit_program(program),
        }
    }
}

fn parse_dependency_source<'a>(
    allocator: &'a Allocator,
    source: &'a str,
) -> Option<ParsedSource<'a>> {
    if let Ok(expression) = Parser::new(allocator, source, SourceType::tsx()).parse_expression() {
        // `parse_expression` stops after the first expression. Statement
        // sources such as effect bodies (`a(); b = c();`) must be read whole,
        // so anything that is not one complete expression parses as a body.
        if source[expression.span().end as usize..].trim().is_empty() {
            return Some(ParsedSource::Expression(expression));
        }
    }

    // Effect bodies are function bodies: they may `return` a cleanup.
    let parsed = Parser::new(allocator, source, SourceType::tsx())
        .with_options(ParseOptions {
            allow_return_outside_function: true,
            ..ParseOptions::default()
        })
        .parse();
    if !parsed.diagnostics.is_empty() {
        return None;
    }
    Some(ParsedSource::Program(parsed.program))
}

/// Collects the identifiers an expression or effect body reads while it runs.
///
/// Code that only runs later is marked deferred: callbacks handed to event
/// listeners, timers, promise reactions, subscriptions and observers, and the
/// cleanup an effect returns. State reads there are not dependencies of the
/// effect, and treating them as such re-ran effects that register listeners on
/// every change (#441). A local function is deferred the same way when every
/// reference to it outside such code hands it to one of those APIs
/// (`const onKey = ...; el.addEventListener("keydown", onKey)`).
pub(super) fn identifier_uses(source: &str) -> Option<Vec<IdentifierUse>> {
    let allocator = Allocator::default();
    let parsed = parse_dependency_source(&allocator, source)?;
    Some(collect_uses_with(|visitor| parsed.visit(visitor)))
}

/// Methods whose function arguments run later, if at all: listeners, promise
/// reactions, subscriptions and timers on `window`. `host().queueTask()` is
/// not one: its task runs at the end of the same update pass.
fn is_deferring_method(name: &str) -> bool {
    is_scheduling_function(name)
        || matches!(
            name,
            "addEventListener"
                | "removeEventListener"
                | "addListener"
                | "removeListener"
                | "then"
                | "catch"
                | "finally"
                | "subscribe"
        )
}

fn is_scheduling_function(name: &str) -> bool {
    matches!(
        name,
        "setTimeout"
            | "setInterval"
            | "requestAnimationFrame"
            | "requestIdleCallback"
            | "queueMicrotask"
    )
}

fn is_observer_constructor(name: &str) -> bool {
    matches!(
        name,
        "MutationObserver" | "ResizeObserver" | "IntersectionObserver" | "PerformanceObserver"
    )
}

fn defers_arguments(callee: &Expression<'_>) -> bool {
    match callee.get_inner_expression() {
        Expression::Identifier(identifier) => is_scheduling_function(&identifier.name),
        Expression::StaticMemberExpression(member) => is_deferring_method(&member.property.name),
        _ => false,
    }
}

/// Whether `expression` is a function, behind parentheses and type
/// assertions such as `((event) => ...) as EventListener`.
fn is_function_expression(expression: &Expression<'_>) -> bool {
    expression.get_inner_expression().is_function()
}

#[derive(Default)]
struct DependencyVisitor {
    identifiers: Vec<IdentifierUse>,
    /// Lexical bindings; the first scope holds the source's top-level ones.
    scopes: Vec<BTreeMap<String, Binding>>,
    /// Nesting depth of functions entered; a `return` at depth 0 hands the
    /// effect's cleanup back.
    function_depth: usize,
    /// Nesting depth of code that only runs later.
    deferred_depth: usize,
    /// Local functions whose bodies only run later (from the first pass).
    deferred_functions: BTreeSet<String>,
    /// Names handed to a deferring API (first pass).
    deferred_references: BTreeSet<String>,
    /// Names referenced anywhere else outside deferred code (first pass).
    other_references: BTreeSet<String>,
    /// Names assigned anywhere (first pass): such a binding may end up
    /// holding any value, whatever it was declared with.
    reassigned: BTreeSet<String>,
}

/// What a local binding holds, as far as calling it is concerned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Binding {
    /// A parameter or a function defined in the source:
    /// calling it runs code the walk sees or code the caller passed in.
    Known,
    /// Any other value, which may alias an imported helper.
    Opaque,
}

impl DependencyVisitor {
    fn binding(&self, name: &str) -> Option<Binding> {
        self.scopes
            .iter()
            .rev()
            .find_map(|scope| scope.get(name).copied())
    }

    fn push_bindings<I>(&mut self, bindings: I)
    where
        I: IntoIterator<Item = String>,
    {
        self.scopes.push(
            bindings
                .into_iter()
                .map(|name| {
                    let binding = self.binding_kind(&name, Binding::Known);
                    (name, binding)
                })
                .collect(),
        );
    }

    fn binding_kind(&self, name: &str, declared: Binding) -> Binding {
        if self.reassigned.contains(name) {
            Binding::Opaque
        } else {
            declared
        }
    }

    fn bind(&mut self, name: &str, binding: Binding) {
        let binding = self.binding_kind(name, binding);
        if self.scopes.is_empty() {
            self.scopes.push(BTreeMap::new());
        }
        if let Some(scope) = self.scopes.last_mut() {
            scope.insert(name.to_owned(), binding);
        }
    }

    fn note_reference(&mut self, name: &str) {
        if self.deferred_depth == 0 {
            self.other_references.insert(name.to_owned());
        }
    }

    fn record(&mut self, name: &str, is_call: bool, is_member_object: bool) {
        let is_local_call = match self.binding(name) {
            None => false,
            Some(Binding::Opaque) if is_call => true,
            Some(_) => return,
        };
        self.identifiers.push(IdentifierUse {
            name: name.to_owned(),
            is_call,
            is_member_object,
            is_deferred: self.deferred_depth > 0,
            is_local_call,
            is_pure_call: false,
        });
    }

    fn deferred<F: FnOnce(&mut Self)>(&mut self, visit: F) {
        self.deferred_depth += 1;
        visit(self);
        self.deferred_depth -= 1;
    }

    /// Visits a value handed to code that calls it later: an inline function
    /// is walked as deferred code, and a named one counts as a deferred
    /// reference.
    fn visit_deferred_value<'a>(&mut self, expression: &Expression<'a>) {
        if is_function_expression(expression) {
            self.deferred(|visitor| visitor.visit_expression(expression));
            return;
        }
        if let Expression::Identifier(identifier) = expression.get_inner_expression() {
            self.deferred_references.insert(identifier.name.to_string());
            // Still a use: a prop handed to a listener is captured by value.
            self.record(identifier.name.as_str(), false, false);
            return;
        }
        self.visit_expression(expression);
    }

    fn visit_deferred_arguments<'a>(&mut self, arguments: &[Argument<'a>]) {
        for argument in arguments {
            match argument.as_expression() {
                Some(expression) => self.visit_deferred_value(expression),
                None => self.visit_argument(argument),
            }
        }
    }

    /// Records the object of a member expression without walking it as a
    /// plain reference. `count.call(...)`, `.apply`, `.bind` and dynamic keys
    /// (`count[method]`) may invoke the accessor, so they still read.
    fn visit_member_object<'a>(&mut self, object: &Expression<'a>, may_invoke: bool) {
        if let Expression::Identifier(identifier) = object.get_inner_expression() {
            self.note_reference(identifier.name.as_str());
            self.record(identifier.name.as_str(), false, !may_invoke);
        } else {
            self.visit_expression(object);
        }
    }

    fn visit_scoped<F: FnOnce(&mut Self)>(&mut self, visit: F) {
        self.push_bindings(std::iter::empty());
        visit(self);
        self.scopes.pop();
    }

    fn walk_function_scope<'a>(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        let mut bindings = parameter_bindings(&function.params);
        if let Some(identifier) = &function.id {
            bindings.push(identifier.name.to_string());
        }
        self.push_bindings(bindings);
        self.function_depth += 1;
        walk::walk_function(self, function, flags);
        self.function_depth -= 1;
        self.scopes.pop();
    }
}

impl<'a> Visit<'a> for DependencyVisitor {
    fn visit_program(&mut self, program: &Program<'a>) {
        // Top-level declarations of an effect body are its locals.
        self.visit_scoped(|visitor| walk::walk_program(visitor, program));
    }

    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        self.note_reference(identifier.name.as_str());
        self.record(identifier.name.as_str(), false, false);
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Some(identifier) = call.callee.get_identifier_reference() {
            self.note_reference(identifier.name.as_str());
            let recorded = self.identifiers.len();
            self.record(identifier.name.as_str(), true, false);
            if let Some(callee) = self.identifiers.get_mut(recorded) {
                callee.is_pure_call = call.pure;
            }
        } else {
            self.visit_expression(&call.callee);
        }
        if defers_arguments(&call.callee) {
            self.visit_deferred_arguments(&call.arguments);
        } else {
            self.visit_arguments(&call.arguments);
        }
    }

    fn visit_new_expression(&mut self, expression: &NewExpression<'a>) {
        let observer = matches!(
            expression.callee.get_inner_expression(),
            Expression::Identifier(identifier) if is_observer_constructor(&identifier.name)
        );
        if observer {
            self.visit_deferred_arguments(&expression.arguments);
        } else {
            walk::walk_new_expression(self, expression);
        }
    }

    fn visit_return_statement(&mut self, statement: &ReturnStatement<'a>) {
        match &statement.argument {
            // The cleanup an effect body returns runs on the next pass.
            Some(argument) if self.function_depth == 0 => self.visit_deferred_value(argument),
            _ => walk::walk_return_statement(self, statement),
        }
    }

    fn visit_static_member_expression(&mut self, member: &StaticMemberExpression<'a>) {
        let may_invoke = is_invoking_member(&member.property.name);
        self.visit_member_object(&member.object, may_invoke);
    }

    fn visit_computed_member_expression(&mut self, member: &ComputedMemberExpression<'a>) {
        let may_invoke = member
            .static_property_name()
            .and_then(|name| name.as_str())
            .is_none_or(is_invoking_member);
        self.visit_member_object(&member.object, may_invoke);
        self.visit_expression(&member.expression);
    }

    fn visit_private_field_expression(&mut self, member: &PrivateFieldExpression<'a>) {
        self.visit_member_object(&member.object, false);
    }

    fn visit_tagged_template_expression(&mut self, expression: &TaggedTemplateExpression<'a>) {
        // A tagged template calls its tag like `tag(...)`.
        if let Some(identifier) = expression.tag.get_identifier_reference() {
            self.note_reference(identifier.name.as_str());
            self.record(identifier.name.as_str(), true, false);
        } else {
            self.visit_expression(&expression.tag);
        }
        self.visit_template_literal(&expression.quasi);
    }

    fn visit_simple_assignment_target(&mut self, target: &SimpleAssignmentTarget<'a>) {
        if let SimpleAssignmentTarget::AssignmentTargetIdentifier(identifier) = target {
            self.reassigned.insert(identifier.name.to_string());
        }
        walk::walk_simple_assignment_target(self, target);
    }

    fn visit_assignment_target_property_identifier(
        &mut self,
        property: &AssignmentTargetPropertyIdentifier<'a>,
    ) {
        self.reassigned.insert(property.binding.name.to_string());
        walk::walk_assignment_target_property_identifier(self, property);
    }

    fn visit_arrow_function_expression(&mut self, function: &ArrowFunctionExpression<'a>) {
        self.push_bindings(parameter_bindings(&function.params));
        self.function_depth += 1;
        walk::walk_arrow_function_expression(self, function);
        self.function_depth -= 1;
        self.scopes.pop();
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        if function.is_declaration()
            && let Some(identifier) = &function.id
        {
            self.bind(identifier.name.as_str(), Binding::Known);
            // A local handler that only reaches deferring APIs runs later.
            if self.deferred_functions.contains(identifier.name.as_str()) {
                self.deferred(|visitor| visitor.walk_function_scope(function, flags));
                return;
            }
        }
        self.walk_function_scope(function, flags);
    }

    fn visit_block_statement(&mut self, statement: &BlockStatement<'a>) {
        self.visit_scoped(|visitor| walk::walk_block_statement(visitor, statement));
    }

    // Loop heads, `switch` cases, static blocks and catch parameters scope
    // their bindings to the statement.
    fn visit_for_statement(&mut self, statement: &ForStatement<'a>) {
        self.visit_scoped(|visitor| walk::walk_for_statement(visitor, statement));
    }

    fn visit_for_in_statement(&mut self, statement: &ForInStatement<'a>) {
        self.visit_scoped(|visitor| walk::walk_for_in_statement(visitor, statement));
    }

    fn visit_for_of_statement(&mut self, statement: &ForOfStatement<'a>) {
        self.visit_scoped(|visitor| walk::walk_for_of_statement(visitor, statement));
    }

    fn visit_switch_statement(&mut self, statement: &SwitchStatement<'a>) {
        self.visit_scoped(|visitor| walk::walk_switch_statement(visitor, statement));
    }

    fn visit_static_block(&mut self, block: &StaticBlock<'a>) {
        self.visit_scoped(|visitor| walk::walk_static_block(visitor, block));
    }

    fn visit_catch_clause(&mut self, clause: &CatchClause<'a>) {
        let bindings = clause
            .param
            .iter()
            .flat_map(|param| param.pattern.get_binding_identifiers())
            .map(|identifier| identifier.name.to_string())
            .collect::<Vec<_>>();
        // A caught value can be anything that was thrown.
        self.push_bindings(std::iter::empty());
        for name in bindings {
            self.bind(&name, Binding::Opaque);
        }
        walk::walk_catch_clause(self, clause);
        self.scopes.pop();
    }

    fn visit_variable_declarator(&mut self, declarator: &VariableDeclarator<'a>) {
        let defines_function = declarator.init.as_ref().is_some_and(is_function_expression);
        let binding = match declarator.id.get_binding_identifier() {
            Some(_) if defines_function => Binding::Known,
            _ => Binding::Opaque,
        };
        for identifier in declarator.id.get_binding_identifiers() {
            self.bind(identifier.name.as_str(), binding);
        }
        // A local handler that only reaches deferring APIs runs later.
        if defines_function
            && let Some(identifier) = declarator.id.get_binding_identifier()
            && self.deferred_functions.contains(identifier.name.as_str())
        {
            self.deferred(|visitor| walk::walk_variable_declarator(visitor, declarator));
            return;
        }
        walk::walk_variable_declarator(self, declarator);
    }
}

fn is_invoking_member(name: &str) -> bool {
    matches!(name, "call" | "apply" | "bind")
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
    // Timers read no component state; their callbacks are skipped above.
    is_scheduling_function(name)
        || matches!(
            name,
            "clearTimeout" | "clearInterval" | "cancelAnimationFrame" | "cancelIdleCallback"
        )
        || matches!(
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

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::sync::mpsc;
    use std::time::Duration;

    use super::{
        DependencyCache, expression_dependencies, expression_dependencies_without_keyed_selectors,
    };
    use crate::codegen::ReactiveDependencies;
    use crate::model::{ComponentModule, PackageContext};
    use crate::parse::analyze_component_module;

    fn package() -> PackageContext {
        PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        }
    }

    /// A component with two states, a computed over one of them and a prop.
    fn probe_module() -> ComponentModule {
        let source = r#"
            import { computed, state } from "@naos-ui/core";

            export function Probe({ label = "x" }: { label?: string } = {}) {
              const open = state(false);
              const count = state(0);
              const doubled = computed(() => count() * 2);
              const shout = computed(() => label.toUpperCase());
              return <p>{label}{open()}{doubled()}{shout()}</p>;
            }
        "#;
        analyze_component_module(source, "probe.wc.tsx", &package()).expect("probe should analyze")
    }

    fn dependencies(source: &str) -> ReactiveDependencies {
        expression_dependencies(source, &probe_module(), &DependencyCache::default(), None)
    }

    fn known(sources: &[&str]) -> ReactiveDependencies {
        ReactiveDependencies::Known(sources.iter().map(|source| (*source).to_owned()).collect())
    }

    #[test]
    fn deep_computed_chains_should_resolve_in_linear_time() {
        // #366: every level reads the previous one twice, so resolving
        // without a cache walked 2^depth computeds and never finished here.
        const DEPTH: usize = 48;
        let mut source = String::from(
            "import { computed, state } from \"@naos-ui/core\";\n\nexport function Chain() {\n  const s = state(1);\n  const c0 = computed(() => s() + 1);\n",
        );
        for level in 1..=DEPTH {
            let previous = level - 1;
            source.push_str(&format!(
                "  const c{level} = computed(() => c{previous}() + c{previous}());\n"
            ));
        }
        source.push_str(&format!(
            "  return <p title={{String(c{DEPTH}())}}>{{c{DEPTH}()}}</p>;\n}}\n"
        ));

        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let result = crate::transform_component_module(&source, "chain.wc.tsx", &package());
            let _ = sender.send(result.map(|result| result.code));
        });
        let code = receiver
            .recv_timeout(Duration::from_secs(60))
            .expect("a deep computed chain should transform without exponential work")
            .expect("a deep computed chain should transform");

        assert!(code.contains("if (dirty & 1)"), "{code}");
    }

    #[test]
    fn computed_cache_should_keep_cycles_unknown_from_every_entry_point() {
        let source = r#"
            import { computed, state } from "@naos-ui/core";

            export function Cycle() {
              const s = state(1);
              const a = computed(() => b() + s());
              const b = computed(() => a() + 1);
              const c = computed(() => s() * 2);
              return <p>{a()}{b()}{c()}</p>;
            }
        "#;
        let module = analyze_component_module(source, "cycle.wc.tsx", &package())
            .expect("cycle should analyze");
        let cache = DependencyCache::default();

        assert_eq!(
            expression_dependencies("a()", &module, &cache, None),
            ReactiveDependencies::Unknown
        );
        assert_eq!(
            expression_dependencies("b()", &module, &cache, None),
            ReactiveDependencies::Unknown
        );
        assert_eq!(
            expression_dependencies("c() + c()", &module, &cache, None),
            ReactiveDependencies::Known(BTreeSet::from(["s".to_owned()]))
        );
    }

    #[test]
    fn effects_should_not_depend_on_reads_inside_listeners_and_timers() {
        // #441: these callbacks run later, so their reads must not re-run the
        // effect (which would register another listener each time).
        for body in [
            r#"document.addEventListener("pointerdown", () => { if (open()) count.set(1) }, { signal: host().signal })"#,
            r#"document.addEventListener("pointerdown", () => helper(open()))"#,
            "host().signal.addEventListener(\"abort\", function () { log(count()) })",
            "const timer = setTimeout(() => count.set(count() + 1), 10)",
            "window.setInterval(() => { if (open()) tick() }, 50)",
            "requestAnimationFrame(() => measure(open()))",
            "queueMicrotask(() => open())",
            "fetchThing().then((value) => count.set(value + count()))",
            "const observer = new ResizeObserver(() => resize(open()))",
            "const stop = store.subscribe((value) => count.set(value))",
        ] {
            let body = body.replace("fetchThing()", "Promise.resolve(1)");
            assert_eq!(dependencies(&body), known(&[]), "{body}");
        }
    }

    #[test]
    fn effects_should_not_depend_on_reads_inside_the_returned_cleanup() {
        assert_eq!(
            dependencies("const seen = count();\nreturn () => helper(open(), seen);"),
            known(&["count"])
        );
    }

    #[test]
    fn effects_should_skip_named_handlers_that_only_reach_listeners() {
        let body = r#"
            const onKey = (event) => { if (open()) helper(event) };
            function onPointer() { count.set(count() + 1) }
            document.addEventListener("keydown", onKey);
            document.addEventListener("pointerdown", onPointer);
            return () => {
              document.removeEventListener("keydown", onKey);
              document.removeEventListener("pointerdown", onPointer);
            };
        "#;
        assert_eq!(dependencies(body), known(&[]));
    }

    #[test]
    fn effects_should_track_handlers_that_also_run_now() {
        // Launchpad's `sync()` runs once synchronously and again from
        // listeners; the synchronous run reads like the effect itself.
        let body = r#"
            const sync = () => { label.length; count(); setTimeout(() => open(), 0) };
            document.addEventListener("input", sync);
            sync();
        "#;
        assert_eq!(dependencies(body), known(&["count", "label"]));
        assert_eq!(
            dependencies(
                "const run = () => helper(); document.addEventListener(\"x\", run); run()"
            ),
            ReactiveDependencies::Unknown
        );
    }

    #[test]
    fn synchronous_callbacks_should_still_be_tracked() {
        assert_eq!(
            dependencies("[1, 2].forEach((value) => console.log(value, count()))"),
            known(&["count"])
        );
        assert_eq!(
            dependencies("[1, 2].filter((value) => value > doubled()).length"),
            known(&["count"])
        );
        assert_eq!(
            dependencies("new Promise((resolve) => resolve(open()))"),
            known(&["open"])
        );
        assert_eq!(
            dependencies("const read = () => open();\nconsole.log(read())"),
            known(&["open"])
        );
    }

    #[test]
    fn listener_props_should_stay_dependencies() {
        // A prop handed to a listener is captured by value; the effect must
        // re-run to pass the new value.
        assert_eq!(
            dependencies(r#"document.addEventListener("x", label)"#),
            known(&["label"])
        );
    }

    #[test]
    fn local_bindings_should_be_scoped_to_their_statement() {
        assert_eq!(
            dependencies("for (const open of [1]) { void open }\nconsole.log(open())"),
            known(&["open"])
        );
        assert_eq!(
            dependencies("try { count() } catch (open) { void open }\nopen()"),
            known(&["count", "open"])
        );
        assert_eq!(
            dependencies("const count = 1;\nconsole.log(count)"),
            known(&[])
        );
    }

    #[test]
    fn uncalled_accessors_should_be_dependencies() {
        // #321: an accessor handed to code that may call it is read.
        assert_eq!(
            dependencies("[open, count].map((s) => s()).join(\",\")"),
            known(&["count", "open"])
        );
        assert_eq!(dependencies("fmt.show(count)"), known(&["count"]));
        assert_eq!(dependencies("fmt.show(doubled)"), known(&["count"]));
        assert_eq!(dependencies("fmt.show({ open })"), known(&["open"]));
        assert_eq!(dependencies("count.call(null)"), known(&["count"]));
        assert_eq!(dependencies("helper(count)"), ReactiveDependencies::Unknown);
    }

    #[test]
    fn accessor_members_should_not_be_reads() {
        assert_eq!(dependencies("count.set(1)"), known(&[]));
        assert_eq!(dependencies("open.update((value) => !value)"), known(&[]));
        assert_eq!(dependencies("label.length"), known(&["label"]));
    }
    #[test]
    fn deferred_code_should_still_depend_on_the_props_it_captures() {
        // Props are captured by value when the effect runs, so a listener
        // that reads one must be re-registered when it changes.
        for body in [
            r#"document.addEventListener("x", () => console.log(label))"#,
            r#"document.addEventListener("x", () => console.log(shout()))"#,
            r#"const onX = () => console.log(label, open()); document.addEventListener("x", onX)"#,
            "return () => console.log(label)",
        ] {
            assert_eq!(dependencies(body), known(&["label"]), "{body}");
        }
        // A computed over state is read live through its accessor.
        assert_eq!(
            dependencies(r#"document.addEventListener("x", () => console.log(doubled()))"#),
            known(&[])
        );
    }

    #[test]
    fn queued_host_tasks_should_count_as_synchronous() {
        // `host().queueTask()` runs at the end of the same update pass.
        assert_eq!(
            dependencies("host().queueTask(() => { if (open()) host().element.focus() })"),
            known(&["open"])
        );
    }

    #[test]
    fn returned_named_cleanups_should_be_deferred() {
        assert_eq!(
            dependencies("const cleanup = () => helper(open());\nreturn cleanup;"),
            known(&[])
        );
    }

    #[test]
    fn switch_cases_should_scope_their_bindings() {
        assert_eq!(
            dependencies(
                "switch (1) { case 1: const count = 1; void count; break }\nconsole.log(count())"
            ),
            known(&["count"])
        );
    }

    #[test]
    fn pure_annotations_should_limit_imported_calls_to_their_arguments() {
        for body in [
            "[/* @__PURE__ */ helper(open(), count())]",
            "[/* #__PURE__ */ helper(open(), count())]",
            "[/* @__PURE__ */ helper(open(), () => count())]",
            "[/* @__PURE__ */ helper([open, count])]",
            "[/* @__PURE__ */ helper(open(), /* @__PURE__ */ other(count()))]",
            "[/* @__PURE__ */ helper(open()) + count()]",
            "const run = helper; [/* @__PURE__ */ run(open(), count())]",
            "[(/* @__PURE__ */ helper(open())).trim(), count()]",
        ] {
            assert_eq!(dependencies(body), known(&["count", "open"]), "{body}");
        }
        // The annotation covers one call and never hides an accessor read.
        for body in [
            "[/* @__PURE__ */ helper(other(open()))]",
            "[/* @__PURE__ */ helper(open()) + other(count())]",
            "[/* @__PURE__ */ helper(open()), helper(open())]",
            "[/* @__PURE__ */ helper(open()).trim()]",
            "[/* PURE */ helper(open())]",
        ] {
            assert_eq!(dependencies(body), ReactiveDependencies::Unknown, "{body}");
        }
        assert_eq!(
            dependencies("[/* @__PURE__ */ doubled(), /* @__PURE__ */ open()]"),
            known(&["count", "open"])
        );
    }

    #[test]
    fn calls_through_local_aliases_should_stay_unknown() {
        assert_eq!(
            dependencies("const read = readExternal;\nhost().element.dataset.x = read()"),
            ReactiveDependencies::Unknown
        );
        assert_eq!(
            dependencies("const read = readExternal;\nsetTimeout(() => read(), 0)"),
            known(&[])
        );
    }

    #[test]
    fn member_access_forms_should_classify_like_dot_access() {
        assert_eq!(dependencies(r#"count["call"](null)"#), known(&["count"]));
        assert_eq!(dependencies("(count).set(1)"), known(&[]));
    }

    #[test]
    fn computed_cache_should_separate_keyed_selector_modes() {
        let source = r#"
            import { computed, state } from "@naos-ui/core";

            export function Rows() {
              const selected = state("a");
              const rows = state(["a", "b"]);
              const isSelected = (id: string) => selected() === id;
              const firstSelected = computed(() => isSelected("a"));
              return (
                <ul>
                  {rows().map((row) => (
                    <li key={row} aria-selected={isSelected(row)}>{String(firstSelected())}</li>
                  ))}
                </ul>
              );
            }
        "#;
        let module = analyze_component_module(source, "rows.wc.tsx", &package())
            .expect("rows should analyze");
        assert_eq!(
            module.keyed_selectors.len(),
            1,
            "{:?}",
            module.keyed_selectors
        );
        let cache = DependencyCache::default();

        assert_eq!(
            expression_dependencies_without_keyed_selectors(
                "firstSelected()",
                &module,
                &cache,
                None
            ),
            known(&[])
        );
        assert_eq!(
            expression_dependencies("firstSelected()", &module, &cache, None),
            known(&["selected"])
        );
        // Handed on uncalled, a selector reads its source in either mode.
        assert_eq!(
            expression_dependencies_without_keyed_selectors(
                "fmt.show(isSelected)",
                &module,
                &cache,
                None
            ),
            known(&["selected"])
        );
    }
    #[test]
    fn reassigned_or_opaque_locals_should_stay_unknown_when_called() {
        for body in [
            "let read = () => \"\";\nread = readExternal;\nhost().element.dataset.x = read()",
            "function read() {}\nread = readExternal;\nread()",
            "let read = () => \"\";\n({ read } = helpers);\nread()",
            "const { read } = helpers;\nread()",
            "for (const read of helpers) read()",
            "try { count() } catch (thrown) { thrown() }",
        ] {
            assert_eq!(dependencies(body), ReactiveDependencies::Unknown, "{body}");
        }
    }

    #[test]
    fn type_assertions_should_not_hide_deferred_callbacks() {
        for body in [
            r#"document.addEventListener("x", ((event: Event) => { if (open()) helper(event) }) as EventListener)"#,
            r#"const onX = (event: Event) => helper(open(), event); document.addEventListener("x", onX as EventListener)"#,
        ] {
            assert_eq!(dependencies(body), known(&[]), "{body}");
        }
    }

    #[test]
    fn tagged_templates_and_dynamic_members_should_classify_as_calls() {
        assert_eq!(
            dependencies("fmt`${count()}`"),
            ReactiveDependencies::Unknown
        );
        assert_eq!(dependencies("count[method](null)"), known(&["count"]));
    }
}
