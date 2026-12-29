//! OXC AST lowering of direct reactive accesses (#531).
//!
//! Rewrites direct reads and writes of component props, `state()`, `computed()`,
//! `event()`, keyed selectors, refs, `clx`, `host()`, and form controls into
//! direct private-field/private-method accesses on the generated Custom Element
//! class, respecting JavaScript lexical scoping (shadowed locals, function
//! parameters, destructuring, nested functions, member property names, and
//! object literal keys). Only reactive accessors that escape as first-class
//! values materialize lazy accessor objects.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrowFunctionExpression, AssignmentTargetPropertyIdentifier, BlockStatement, CallExpression,
    CatchClause, Class, ComputedMemberExpression, Declaration, Expression, ForInStatement,
    ForOfStatement, ForStatement, FormalParameters, Function, FunctionBody, IdentifierReference,
    MethodDefinition, NewExpression, ObjectProperty, PrivateFieldExpression, Program,
    PropertyDefinition, PropertyKey, SimpleAssignmentTarget, Statement, StaticBlock,
    StaticMemberExpression, SwitchStatement, TaggedTemplateExpression, UnaryExpression,
    VariableDeclarationKind,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::{ParseOptions, Parser};
use oxc_span::{GetSpan, SourceType};
use oxc_syntax::operator::UnaryOperator;
use oxc_syntax::scope::ScopeFlags;

use crate::model::{ComponentModule, PropKind};

use super::escape_js_string;

/// Compile-time classification of every component-level binding name.
pub(super) struct LoweringEnv {
    bindings: BTreeMap<String, ComponentBinding>,
    /// Name of the boolean prop combined with `this.#formDisabled`, if any.
    form_disabled_prop: Option<String>,
    /// Declared custom event names indexed by event index.
    event_names: Vec<String>,
    /// Compiles every `host()` to the handle instead of direct access.
    pub(super) keeps_host_handle: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ComponentBinding {
    Prop(usize),
    State(usize),
    Computed(usize),
    Event(usize),
    KeyedSelector(usize),
    ElementRef(usize),
    Clx,
    Host,
    FormControl,
}

/// Records which private fields, methods, and runtime helpers are actually
/// referenced across all lowered expressions and callbacks of a component.
#[derive(Debug, Default)]
pub(super) struct LoweringUsage {
    pub(super) states_read: BTreeSet<usize>,
    pub(super) states_set: BTreeSet<usize>,
    pub(super) states_update: BTreeSet<usize>,
    pub(super) states_escaped: BTreeSet<usize>,
    pub(super) computeds_called: BTreeSet<usize>,
    pub(super) computeds_escaped: BTreeSet<usize>,
    pub(super) events_emitted: BTreeSet<usize>,
    pub(super) events_escaped: BTreeSet<usize>,
    pub(super) selectors_called: BTreeSet<usize>,
    pub(super) selectors_escaped: BTreeSet<usize>,
    pub(super) uses_host_call: bool,
    pub(super) uses_host_escaped: bool,
    /// `host().element`, `.id` or `.root` were read without the handle.
    pub(super) bypasses_host: bool,
    /// `host().signal` was read without the handle.
    pub(super) reads_host_signal: bool,
    pub(super) uses_clx: bool,
    /// Fragments lowered so far. It lives with the recorded usage because a
    /// cached fragment records none: its accesses are already in this record.
    lowered: BTreeMap<LoweringKey, (LoweredCode, BTreeSet<String>)>,
}

/// Everything besides the environment that decides how a fragment is lowered.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct LoweringKey {
    source: String,
    extra_shadowed: Vec<String>,
    /// `None` without capture analysis, otherwise its `is_callback_wrapper`.
    captures: Option<bool>,
}

/// Output of lowering a single expression or callback source string.
#[derive(Debug, Clone)]
pub(super) struct LoweredCode {
    pub(super) code: String,
    /// True when at least one binding was accessed inside a non-arrow
    /// function or class body, requiring `const __naosSelf = this;` in the
    /// enclosing method or block.
    pub(super) uses_self_alias: bool,
}

impl LoweringEnv {
    pub(super) fn new(module: &ComponentModule, element_ref_names: &[String]) -> Self {
        let mut bindings = BTreeMap::new();
        for (index, prop) in module.props.iter().enumerate() {
            bindings.insert(prop.local_name.clone(), ComponentBinding::Prop(index));
        }
        for (index, state) in module.states.iter().enumerate() {
            bindings.insert(state.local_name.clone(), ComponentBinding::State(index));
        }
        for (index, computed) in module.computed.iter().enumerate() {
            bindings.insert(
                computed.local_name.clone(),
                ComponentBinding::Computed(index),
            );
        }
        for (index, event) in module.events.iter().enumerate() {
            bindings.insert(event.local_name.clone(), ComponentBinding::Event(index));
        }
        for (index, selector) in module.keyed_selectors.iter().enumerate() {
            bindings.insert(
                selector.local_name.clone(),
                ComponentBinding::KeyedSelector(index),
            );
        }
        for (index, ref_name) in element_ref_names.iter().enumerate() {
            bindings.insert(ref_name.clone(), ComponentBinding::ElementRef(index));
        }
        if let Some(clx_local) = &module.clx_local {
            bindings.insert(clx_local.clone(), ComponentBinding::Clx);
        }
        if module.uses_host_helpers {
            bindings.insert("host".to_owned(), ComponentBinding::Host);
        }
        if let Some(form) = module.form_controls.first() {
            bindings.insert(form.local_name.clone(), ComponentBinding::FormControl);
        }
        let form_disabled_prop = module.form_controls.first().and_then(|form| {
            let expr = form.disabled_expression.as_deref()?.trim();
            module
                .props
                .iter()
                .find(|prop| prop.local_name == expr && matches!(prop.kind, PropKind::Boolean))
                .map(|prop| prop.local_name.clone())
        });
        let event_names = module
            .events
            .iter()
            .map(|event| event.event_name.clone())
            .collect();

        Self {
            bindings,
            form_disabled_prop,
            event_names,
            keeps_host_handle: false,
        }
    }

    pub(super) fn prop_read_expression(&self, prop_name: &str, receiver: &str) -> String {
        if self.form_disabled_prop.as_deref() == Some(prop_name) {
            format!("({receiver}.#props.{prop_name} || {receiver}.#formDisabled)")
        } else {
            format!("{receiver}.#props.{prop_name}")
        }
    }

    /// Lowers an expression or statement/callback source string, rewriting
    /// free component bindings to direct private member accesses.
    pub(super) fn lower(
        &self,
        source: &str,
        extra_shadowed: &[&str],
        usage: &RefCell<LoweringUsage>,
    ) -> LoweredCode {
        self.lower_cached(source, extra_shadowed, None, usage).0
    }

    /// Lowers `source` like [`Self::lower`], keeping the props its nested
    /// functions capture as plain names, and returns those names. See
    /// [`Self::props_captured_by_nested_functions`] for what counts.
    pub(super) fn lower_capturing(
        &self,
        source: &str,
        extra_shadowed: &[&str],
        is_callback_wrapper: bool,
        usage: &RefCell<LoweringUsage>,
    ) -> (LoweredCode, BTreeSet<String>) {
        self.lower_cached(source, extra_shadowed, Some(is_callback_wrapper), usage)
    }

    /// Parses each distinct fragment once per code generation pass (#579).
    /// Component bodies are lowered before the module is emitted, to know the
    /// members they use, and again when they are written out.
    fn lower_cached(
        &self,
        source: &str,
        extra_shadowed: &[&str],
        captures: Option<bool>,
        usage: &RefCell<LoweringUsage>,
    ) -> (LoweredCode, BTreeSet<String>) {
        let unchanged = || {
            let code = LoweredCode {
                code: source.to_owned(),
                uses_self_alias: false,
            };
            (code, BTreeSet::new())
        };
        // `arguments` is lowered in components without bindings as well.
        let may_use_arguments = source.contains("arguments") || source.contains("\\u");
        if (self.bindings.is_empty() && !may_use_arguments) || source.trim().is_empty() {
            return unchanged();
        }
        let key = LoweringKey {
            source: source.to_owned(),
            extra_shadowed: extra_shadowed.iter().map(|s| (*s).to_owned()).collect(),
            captures,
        };
        if let Some(lowered) = usage.borrow().lowered.get(&key) {
            return lowered.clone();
        }
        let allocator = Allocator::default();
        let Some(parsed) = parse_js_source(&allocator, source) else {
            return unchanged();
        };

        let captured = captures.map_or_else(BTreeSet::new, |is_callback_wrapper| {
            self.captured_props(&parsed, extra_shadowed, is_callback_wrapper)
        });
        let mut shadowed = extra_shadowed.to_vec();
        shadowed.extend(captured.iter().map(String::as_str));
        let mut visitor = LoweringVisitor::new(self, source, &shadowed, usage);
        parsed.visit(&mut visitor);
        let code = apply_edits(source, visitor.edits, &visitor.asi_guarded_starts);
        let lowered = LoweredCode {
            code,
            uses_self_alias: visitor.uses_self_alias,
        };
        let result = (lowered, captured);
        usage.borrow_mut().lowered.insert(key, result.clone());
        result
    }

    /// Collects the prop local names referenced inside any nested function of
    /// `source` (or anywhere in `source` when `include_top_level` is true and
    /// `source` contains at least one nested function), respecting lexical
    /// shadowing. Used to emit minimal prop snapshots only for closures and
    /// effects that actually capture props.
    pub(super) fn props_captured_by_nested_functions(
        &self,
        source: &str,
        extra_shadowed: &[&str],
        is_callback_wrapper: bool,
    ) -> BTreeSet<String> {
        if self.bindings.is_empty() || source.trim().is_empty() {
            return BTreeSet::new();
        }
        let allocator = Allocator::default();
        let Some(parsed) = parse_js_source(&allocator, source) else {
            return BTreeSet::new();
        };
        self.captured_props(&parsed, extra_shadowed, is_callback_wrapper)
    }

    fn captured_props(
        &self,
        parsed: &ParsedJs<'_>,
        extra_shadowed: &[&str],
        is_callback_wrapper: bool,
    ) -> BTreeSet<String> {
        let mut visitor = PropCaptureVisitor::new(self, extra_shadowed, is_callback_wrapper);
        parsed.visit(&mut visitor);
        visitor.captured
    }
}

enum ParsedJs<'a> {
    Expression(Expression<'a>),
    Program(Program<'a>),
}

impl<'a> ParsedJs<'a> {
    fn visit<V: Visit<'a>>(&self, visitor: &mut V) {
        match self {
            Self::Expression(expression) => visitor.visit_expression(expression),
            Self::Program(program) => visitor.visit_program(program),
        }
    }
}

#[cfg(test)]
thread_local! {
    /// Fragments parsed on this thread, to test that repeated lowering does not.
    static PARSED_FRAGMENTS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn parse_js_source<'a>(allocator: &'a Allocator, source: &'a str) -> Option<ParsedJs<'a>> {
    #[cfg(test)]
    PARSED_FRAGMENTS.set(PARSED_FRAGMENTS.get() + 1);
    if let Ok(expression) = Parser::new(allocator, source, SourceType::tsx()).parse_expression()
        && source[expression.span().end as usize..].trim().is_empty()
    {
        return Some(ParsedJs::Expression(expression));
    }

    let parsed = Parser::new(allocator, source, SourceType::tsx())
        .with_options(ParseOptions {
            allow_return_outside_function: true,
            ..ParseOptions::default()
        })
        .parse();
    if !parsed.diagnostics.is_empty() {
        return None;
    }
    Some(ParsedJs::Program(parsed.program))
}

struct TextEdit {
    start: usize,
    end: usize,
    replacement: String,
}

fn needs_asi_semicolon(replacement: &str) -> bool {
    matches!(
        replacement.as_bytes().first(),
        Some(b'(' | b'[' | b'`' | b'/' | b'+' | b'-')
    )
}

fn apply_edits(
    source: &str,
    mut edits: Vec<TextEdit>,
    asi_guarded_starts: &BTreeSet<usize>,
) -> String {
    if edits.is_empty() {
        return source.to_owned();
    }
    edits.sort_by_key(|edit| edit.start);
    let mut out = String::with_capacity(source.len() + edits.len() * 12);
    let mut cursor = 0;
    for edit in edits {
        if edit.start < cursor || edit.end > source.len() {
            continue;
        }
        out.push_str(&source[cursor..edit.start]);
        if asi_guarded_starts.contains(&edit.start) && needs_asi_semicolon(&edit.replacement) {
            out.push(';');
        }
        // `typeof(host()).id` only separates its tokens with the parenthesis.
        if out.ends_with(is_identifier_char) && edit.replacement.starts_with(is_identifier_char) {
            out.push(' ');
        }
        out.push_str(&edit.replacement);
        cursor = edit.end;
    }
    out.push_str(&source[cursor..]);
    out
}

fn is_identifier_char(character: char) -> bool {
    character.is_alphanumeric() || matches!(character, '_' | '$')
}

struct LoweringVisitor<'e> {
    env: &'e LoweringEnv,
    source: &'e str,
    usage: &'e RefCell<LoweringUsage>,
    scopes: Vec<BTreeSet<String>>,
    non_arrow_depth: usize,
    /// Inside the callee of `new`, which would end at a lowered call.
    in_new_callee: bool,
    uses_self_alias: bool,
    edits: Vec<TextEdit>,
    asi_guarded_starts: BTreeSet<usize>,
}

impl<'e> LoweringVisitor<'e> {
    fn new(
        env: &'e LoweringEnv,
        source: &'e str,
        extra_shadowed: &[&str],
        usage: &'e RefCell<LoweringUsage>,
    ) -> Self {
        let initial = extra_shadowed.iter().map(|s| (*s).to_owned()).collect();
        Self {
            env,
            source,
            usage,
            scopes: vec![initial],
            non_arrow_depth: 0,
            in_new_callee: false,
            uses_self_alias: false,
            edits: Vec::new(),
            asi_guarded_starts: BTreeSet::new(),
        }
    }

    /// Marks the start byte of every `ExpressionStatement` that follows a
    /// previous statement lacking an explicit trailing `;`. If lowering replaces
    /// the leading identifier of that statement with text starting with `(`,
    /// `[`, `` ` ``, `/`, `+`, or `-` (for example `(this.#refs.dialog ?? null)`
    /// or `(0, this.#props.onSelect)`), `apply_edits` prepends `;` so ASI does
    /// not merge it into the preceding statement.
    fn record_asi_guarded_starts(&mut self, statements: &[Statement<'_>]) {
        for pair in statements.windows(2) {
            let prev_end = pair[0].span().end as usize;
            if self
                .source
                .get(..prev_end)
                .is_some_and(|s| s.ends_with(';'))
            {
                continue;
            }
            if let Statement::ExpressionStatement(expr_stmt) = &pair[1] {
                self.asi_guarded_starts
                    .insert(expr_stmt.span.start as usize);
            }
        }
    }

    fn is_shadowed(&self, name: &str) -> bool {
        self.scopes.iter().rev().any(|scope| scope.contains(name))
    }

    fn receiver(&mut self) -> &'static str {
        if self.non_arrow_depth > 0 {
            self.uses_self_alias = true;
            "__naosSelf"
        } else {
            "this"
        }
    }

    /// Visits an operand that is written or deleted. For `host().element` that
    /// only affects the handle; `this = …` and `delete this` would not parse.
    fn visit_reference(&mut self, expression: &Expression<'_>) {
        if let Expression::StaticMemberExpression(member) = expression.get_inner_expression() {
            self.visit_expression(&member.object);
        } else {
            self.visit_expression(expression);
        }
    }

    /// `new __naosFormHandle(this).x()` would construct the helper, not `x`.
    fn as_operand(&self, replacement: String) -> String {
        if self.in_new_callee && replacement.ends_with(')') && !replacement.starts_with('(') {
            format!("({replacement})")
        } else {
            replacement
        }
    }

    /// Resolves the members of `host()` that need no runtime object, so a
    /// component that reads its element does not load the whole host API.
    fn lower_host_member(&mut self, member: &StaticMemberExpression<'_>) -> bool {
        let Expression::CallExpression(call) = member.object.get_inner_expression() else {
            return false;
        };
        let Expression::Identifier(callee) = call.callee.get_inner_expression() else {
            return false;
        };
        if self.env.keeps_host_handle
            || member.optional
            || call.optional
            || !call.arguments.is_empty()
            || self.is_shadowed(callee.name.as_str())
            || !matches!(
                self.env.bindings.get(callee.name.as_str()),
                Some(ComponentBinding::Host)
            )
        {
            return false;
        }
        let property = member.property.name.as_str();
        if !matches!(property, "element" | "id" | "root" | "signal") {
            return false;
        }
        {
            let mut usage = self.usage.borrow_mut();
            if property == "signal" {
                usage.reads_host_signal = true;
            } else {
                usage.bypasses_host = true;
            }
        }
        let recv = self.receiver();
        let replacement = match property {
            "element" => recv.to_owned(),
            "id" => format!("__naosHostId({recv}[__naosKernel])"),
            "root" => format!("{recv}[__naosKernel].root"),
            _ => format!("__naosLifecycleSignal({recv}[__naosKernel])"),
        };
        let replacement = self.as_operand(replacement);
        self.edits.push(TextEdit {
            start: member.span.start as usize,
            end: member.span.end as usize,
            replacement,
        });
        true
    }

    fn lower_value_ref(&mut self, name: &str) -> Option<String> {
        if self.is_shadowed(name) {
            return None;
        }
        if name == "arguments" && self.non_arrow_depth == 0 {
            // It would read what the runtime passes to the generated method.
            return Some("[]".to_owned());
        }
        let binding = *self.env.bindings.get(name)?;
        let recv = self.receiver();
        let mut usage = self.usage.borrow_mut();
        let replacement = match binding {
            ComponentBinding::Prop(_) => self.env.prop_read_expression(name, recv),
            ComponentBinding::State(idx) => {
                usage.states_escaped.insert(idx);
                usage.states_read.insert(idx);
                usage.states_set.insert(idx);
                format!("{recv}.#accS{idx}()")
            }
            ComponentBinding::Computed(idx) => {
                usage.computeds_called.insert(idx);
                usage.computeds_escaped.insert(idx);
                format!("{recv}.#accC{idx}()")
            }
            ComponentBinding::Event(idx) => {
                usage.events_escaped.insert(idx);
                format!("{recv}.#accE{idx}()")
            }
            ComponentBinding::KeyedSelector(idx) => {
                usage.selectors_called.insert(idx);
                usage.selectors_escaped.insert(idx);
                format!("{recv}.#accK{idx}()")
            }
            ComponentBinding::ElementRef(_) => format!("({recv}.#refs.{name} ?? null)"),
            ComponentBinding::Clx => {
                usage.uses_clx = true;
                "__naosClx".to_owned()
            }
            ComponentBinding::Host => {
                usage.uses_host_escaped = true;
                format!("{recv}.#hostFn()")
            }
            ComponentBinding::FormControl => {
                format!("__naosFormHandle({recv})")
            }
        };
        drop(usage);
        Some(self.as_operand(replacement))
    }

    /// A computed key runs in the scope around the class, with its `this`.
    fn visit_class_key(&mut self, key: &PropertyKey<'_>) {
        self.non_arrow_depth -= 1;
        self.visit_property_key(key);
        self.non_arrow_depth += 1;
    }

    fn push_scope(&mut self, names: BTreeSet<String>) {
        self.scopes.push(names);
    }

    fn pop_scope(&mut self) {
        self.scopes.pop();
    }
}

impl<'a, 'e> Visit<'a> for LoweringVisitor<'e> {
    fn visit_program(&mut self, program: &Program<'a>) {
        self.record_asi_guarded_starts(&program.body);
        let mut names = block_declared_names(&program.body);
        collect_var_names_in_statements(&program.body, &mut names);
        self.push_scope(names);
        walk::walk_program(self, program);
        self.pop_scope();
    }

    fn visit_block_statement(&mut self, block: &BlockStatement<'a>) {
        self.record_asi_guarded_starts(&block.body);
        let names = block_declared_names(&block.body);
        self.push_scope(names);
        walk::walk_block_statement(self, block);
        self.pop_scope();
    }

    fn visit_function_body(&mut self, body: &FunctionBody<'a>) {
        self.record_asi_guarded_starts(&body.statements);
        let mut names = block_declared_names(&body.statements);
        collect_var_names_in_statements(&body.statements, &mut names);
        self.push_scope(names);
        walk::walk_function_body(self, body);
        self.pop_scope();
    }

    fn visit_switch_statement(&mut self, statement: &SwitchStatement<'a>) {
        self.visit_expression(&statement.discriminant);
        let mut names = BTreeSet::new();
        for case in &statement.cases {
            names.extend(block_declared_names(&case.consequent));
        }
        self.push_scope(names);
        for case in &statement.cases {
            self.record_asi_guarded_starts(&case.consequent);
            self.visit_switch_case(case);
        }
        self.pop_scope();
    }

    fn visit_for_statement(&mut self, statement: &ForStatement<'a>) {
        let mut names = BTreeSet::new();
        if let Some(oxc_ast::ast::ForStatementInit::VariableDeclaration(decl)) = &statement.init {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.push_scope(names);
        walk::walk_for_statement(self, statement);
        self.pop_scope();
    }

    fn visit_for_in_statement(&mut self, statement: &ForInStatement<'a>) {
        let mut names = BTreeSet::new();
        if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &statement.left {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.push_scope(names);
        walk::walk_for_in_statement(self, statement);
        self.pop_scope();
    }

    fn visit_for_of_statement(&mut self, statement: &ForOfStatement<'a>) {
        let mut names = BTreeSet::new();
        if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &statement.left {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.push_scope(names);
        walk::walk_for_of_statement(self, statement);
        self.pop_scope();
    }

    fn visit_catch_clause(&mut self, clause: &CatchClause<'a>) {
        let mut names = BTreeSet::new();
        if let Some(param) = &clause.param {
            for id in param.pattern.get_binding_identifiers() {
                names.insert(id.name.to_string());
            }
        }
        self.push_scope(names);
        walk::walk_catch_clause(self, clause);
        self.pop_scope();
    }

    fn visit_static_block(&mut self, block: &StaticBlock<'a>) {
        self.record_asi_guarded_starts(&block.body);
        let mut names = block_declared_names(&block.body);
        collect_var_names_in_statements(&block.body, &mut names);
        self.push_scope(names);
        self.non_arrow_depth += 1;
        walk::walk_static_block(self, block);
        self.non_arrow_depth -= 1;
        self.pop_scope();
    }

    fn visit_class(&mut self, class: &Class<'a>) {
        if let Some(heritage) = &class.heritage {
            self.visit_expression(&heritage.expression);
        }
        let mut names = BTreeSet::new();
        if let Some(id) = &class.id {
            names.insert(id.name.to_string());
        }
        self.push_scope(names);
        self.non_arrow_depth += 1;
        self.visit_class_body(&class.body);
        self.non_arrow_depth -= 1;
        self.pop_scope();
    }

    fn visit_arrow_function_expression(&mut self, function: &ArrowFunctionExpression<'a>) {
        let names = parameter_names(&function.params);
        self.push_scope(names);
        walk::walk_arrow_function_expression(self, function);
        self.pop_scope();
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        let mut names = parameter_names(&function.params);
        if let Some(id) = &function.id {
            names.insert(id.name.to_string());
        }
        self.push_scope(names);
        self.non_arrow_depth += 1;
        walk::walk_function(self, function, flags);
        self.non_arrow_depth -= 1;
        self.pop_scope();
    }

    fn visit_object_property(&mut self, property: &ObjectProperty<'a>) {
        if property.shorthand {
            if let Expression::Identifier(id) = &property.value
                && let Some(replacement) = self.lower_value_ref(id.name.as_str())
            {
                self.edits.push(TextEdit {
                    start: property.span.start as usize,
                    end: property.span.end as usize,
                    replacement: format!("{}: {replacement}", id.name),
                });
            }
            return;
        }
        if property.key.is_computed() {
            self.visit_property_key(&property.key);
        }
        self.visit_expression(&property.value);
    }

    fn visit_method_definition(&mut self, method: &MethodDefinition<'a>) {
        if method.key.is_computed() {
            self.visit_class_key(&method.key);
        }
        self.visit_function(&method.value, ScopeFlags::empty());
    }

    fn visit_property_definition(&mut self, property: &PropertyDefinition<'a>) {
        if property.key.is_computed() {
            self.visit_class_key(&property.key);
        }
        if let Some(value) = &property.value {
            self.visit_expression(value);
        }
    }

    fn visit_assignment_target_property_identifier(
        &mut self,
        property: &AssignmentTargetPropertyIdentifier<'a>,
    ) {
        // Only lower the default initializer expression, not the assignment target itself.
        if let Some(init) = &property.init {
            self.visit_expression(init);
        }
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let inner_callee = call.callee.get_inner_expression();
        if let Expression::Identifier(id) = inner_callee
            && !self.is_shadowed(id.name.as_str())
            && let Some(&binding) = self.env.bindings.get(id.name.as_str())
        {
            if !call.optional {
                match binding {
                    ComponentBinding::State(idx) if call.arguments.is_empty() => {
                        let recv = self.receiver();
                        self.usage.borrow_mut().states_read.insert(idx);
                        self.edits.push(TextEdit {
                            start: call.span.start as usize,
                            end: call.span.end as usize,
                            replacement: format!("{recv}.#s{idx}"),
                        });
                        return;
                    }
                    ComponentBinding::Computed(idx) if call.arguments.is_empty() => {
                        let recv = self.receiver();
                        self.usage.borrow_mut().computeds_called.insert(idx);
                        self.edits.push(TextEdit {
                            start: call.callee.span().start as usize,
                            end: call.callee.span().end as usize,
                            replacement: format!("{recv}.#c{idx}"),
                        });
                        return;
                    }
                    ComponentBinding::KeyedSelector(idx)
                        if call.arguments.len() == 1
                            && !matches!(
                                call.arguments[0],
                                oxc_ast::ast::Argument::SpreadElement(_)
                            ) =>
                    {
                        let recv = self.receiver();
                        self.usage.borrow_mut().selectors_called.insert(idx);
                        self.edits.push(TextEdit {
                            start: call.callee.span().start as usize,
                            end: call.callee.span().end as usize,
                            replacement: format!("{recv}.#k{idx}"),
                        });
                        self.visit_arguments(&call.arguments);
                        return;
                    }
                    ComponentBinding::Host if call.arguments.is_empty() => {
                        let recv = self.receiver();
                        self.usage.borrow_mut().uses_host_call = true;
                        self.edits.push(TextEdit {
                            start: call.callee.span().start as usize,
                            end: call.callee.span().end as usize,
                            replacement: format!("{recv}.#host"),
                        });
                        return;
                    }
                    ComponentBinding::Prop(_) => {
                        let recv = self.receiver();
                        let prop_expr = self.env.prop_read_expression(id.name.as_str(), recv);
                        // Indirect call preserves `this === undefined` for callback props.
                        self.edits.push(TextEdit {
                            start: call.callee.span().start as usize,
                            end: call.callee.span().end as usize,
                            replacement: format!("(0, {prop_expr})"),
                        });
                        self.visit_arguments(&call.arguments);
                        return;
                    }
                    _ => {}
                }
            } else if matches!(binding, ComponentBinding::Prop(_)) {
                let recv = self.receiver();
                let prop_expr = self.env.prop_read_expression(id.name.as_str(), recv);
                self.edits.push(TextEdit {
                    start: call.callee.span().start as usize,
                    end: call.callee.span().end as usize,
                    replacement: format!("(0, {prop_expr})"),
                });
                self.visit_arguments(&call.arguments);
                return;
            }
        }

        if !call.optional
            && let Expression::StaticMemberExpression(member) = inner_callee
            && !member.optional
            && let Expression::Identifier(obj) = member.object.get_inner_expression()
            && !self.is_shadowed(obj.name.as_str())
            && let Some(&binding) = self.env.bindings.get(obj.name.as_str())
        {
            match (binding, member.property.name.as_str()) {
                (ComponentBinding::State(idx), "set") => {
                    let recv = self.receiver();
                    self.usage.borrow_mut().states_set.insert(idx);
                    self.edits.push(TextEdit {
                        start: call.callee.span().start as usize,
                        end: call.callee.span().end as usize,
                        replacement: format!("{recv}.#setS{idx}"),
                    });
                    self.visit_arguments(&call.arguments);
                    return;
                }
                (ComponentBinding::State(idx), "update") => {
                    let recv = self.receiver();
                    {
                        let mut usage = self.usage.borrow_mut();
                        usage.states_set.insert(idx);
                        usage.states_update.insert(idx);
                    }
                    self.edits.push(TextEdit {
                        start: call.callee.span().start as usize,
                        end: call.callee.span().end as usize,
                        replacement: format!("{recv}.#updateS{idx}"),
                    });
                    self.visit_arguments(&call.arguments);
                    return;
                }
                (ComponentBinding::Event(idx), "emit") => {
                    let recv = self.receiver();
                    self.usage.borrow_mut().events_emitted.insert(idx);
                    self.edits.push(TextEdit {
                        start: call.callee.span().start as usize,
                        end: call.callee.span().end as usize,
                        replacement: format!("{recv}.#emit{idx}"),
                    });
                    self.visit_arguments(&call.arguments);
                    return;
                }
                _ => {}
            }
        }

        walk::walk_call_expression(self, call);
    }

    fn visit_static_member_expression(&mut self, member: &StaticMemberExpression<'a>) {
        if !member.optional
            && let Expression::Identifier(obj) = member.object.get_inner_expression()
            && !self.is_shadowed(obj.name.as_str())
            && let Some(&ComponentBinding::Event(idx)) = self.env.bindings.get(obj.name.as_str())
            && member.property.name == "eventName"
        {
            self.edits.push(TextEdit {
                start: member.span.start as usize,
                end: member.span.end as usize,
                replacement: format!("\"{}\"", escape_js_string(&self.env.event_names[idx])),
            });
            return;
        }
        if self.lower_host_member(member) {
            return;
        }
        // Only visit the object; `member.property` is a property name, not a variable reference.
        self.visit_expression(&member.object);
    }

    fn visit_simple_assignment_target(&mut self, target: &SimpleAssignmentTarget<'a>) {
        if let SimpleAssignmentTarget::StaticMemberExpression(member) = target {
            self.visit_expression(&member.object);
        } else if let Some(expression) = target.get_expression() {
            self.visit_reference(expression);
        } else {
            walk::walk_simple_assignment_target(self, target);
        }
    }

    fn visit_new_expression(&mut self, expression: &NewExpression<'a>) {
        let outer = std::mem::replace(&mut self.in_new_callee, true);
        self.visit_expression(&expression.callee);
        self.in_new_callee = outer;
        self.visit_arguments(&expression.arguments);
    }

    fn visit_unary_expression(&mut self, expression: &UnaryExpression<'a>) {
        if expression.operator == UnaryOperator::Delete {
            self.visit_reference(&expression.argument);
        } else {
            walk::walk_unary_expression(self, expression);
        }
    }

    fn visit_computed_member_expression(&mut self, member: &ComputedMemberExpression<'a>) {
        self.visit_expression(&member.object);
        self.visit_expression(&member.expression);
    }

    fn visit_private_field_expression(&mut self, member: &PrivateFieldExpression<'a>) {
        self.visit_expression(&member.object);
    }

    fn visit_tagged_template_expression(&mut self, expr: &TaggedTemplateExpression<'a>) {
        if let Expression::Identifier(id) = expr.tag.get_inner_expression()
            && !self.is_shadowed(id.name.as_str())
            && matches!(
                self.env.bindings.get(id.name.as_str()),
                Some(ComponentBinding::Prop(_))
            )
        {
            let recv = self.receiver();
            let prop_expr = self.env.prop_read_expression(id.name.as_str(), recv);
            self.edits.push(TextEdit {
                start: expr.tag.span().start as usize,
                end: expr.tag.span().end as usize,
                replacement: format!("(0, {prop_expr})"),
            });
            self.visit_template_literal(&expr.quasi);
            return;
        }
        walk::walk_tagged_template_expression(self, expr);
    }

    fn visit_identifier_reference(&mut self, id: &IdentifierReference<'a>) {
        if let Some(replacement) = self.lower_value_ref(id.name.as_str()) {
            self.edits.push(TextEdit {
                start: id.span.start as usize,
                end: id.span.end as usize,
                replacement,
            });
        }
    }
}

/// Finds component props referenced inside nested functions (so effects and
/// closures only allocate prop snapshots when they actually capture props).
struct PropCaptureVisitor<'e> {
    env: &'e LoweringEnv,
    scopes: Vec<BTreeSet<String>>,
    /// Function depth inside `source`. When `is_callback_wrapper` is true
    /// (e.g. an authored `effect(() => { ... })` callback), depth 1 is the
    /// callback itself and depth >= 2 is a nested closure/cleanup inside it.
    /// When false (a plain expression like `<Child onPick={() => label} />`),
    /// depth >= 1 is a closure inside the expression.
    depth: usize,
    capture_threshold: usize,
    captured: BTreeSet<String>,
}

impl<'e> PropCaptureVisitor<'e> {
    fn new(env: &'e LoweringEnv, extra_shadowed: &[&str], is_callback_wrapper: bool) -> Self {
        let initial = extra_shadowed.iter().map(|s| (*s).to_owned()).collect();
        Self {
            env,
            scopes: vec![initial],
            depth: 0,
            capture_threshold: if is_callback_wrapper { 2 } else { 1 },
            captured: BTreeSet::new(),
        }
    }

    fn is_shadowed(&self, name: &str) -> bool {
        self.scopes.iter().rev().any(|scope| scope.contains(name))
    }

    fn note_identifier(&mut self, name: &str) {
        if self.depth >= self.capture_threshold
            && !self.is_shadowed(name)
            && matches!(self.env.bindings.get(name), Some(ComponentBinding::Prop(_)))
        {
            self.captured.insert(name.to_owned());
        }
    }
}

impl<'a, 'e> Visit<'a> for PropCaptureVisitor<'e> {
    fn visit_program(&mut self, program: &Program<'a>) {
        let mut names = block_declared_names(&program.body);
        collect_var_names_in_statements(&program.body, &mut names);
        self.scopes.push(names);
        walk::walk_program(self, program);
        self.scopes.pop();
    }

    fn visit_block_statement(&mut self, block: &BlockStatement<'a>) {
        self.scopes.push(block_declared_names(&block.body));
        walk::walk_block_statement(self, block);
        self.scopes.pop();
    }

    fn visit_function_body(&mut self, body: &FunctionBody<'a>) {
        let mut names = block_declared_names(&body.statements);
        collect_var_names_in_statements(&body.statements, &mut names);
        self.scopes.push(names);
        walk::walk_function_body(self, body);
        self.scopes.pop();
    }

    fn visit_arrow_function_expression(&mut self, function: &ArrowFunctionExpression<'a>) {
        self.scopes.push(parameter_names(&function.params));
        self.depth += 1;
        walk::walk_arrow_function_expression(self, function);
        self.depth -= 1;
        self.scopes.pop();
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        let mut names = parameter_names(&function.params);
        if let Some(id) = &function.id {
            names.insert(id.name.to_string());
        }
        self.scopes.push(names);
        self.depth += 1;
        walk::walk_function(self, function, flags);
        self.depth -= 1;
        self.scopes.pop();
    }

    fn visit_catch_clause(&mut self, clause: &CatchClause<'a>) {
        let mut names = BTreeSet::new();
        if let Some(param) = &clause.param {
            for id in param.pattern.get_binding_identifiers() {
                names.insert(id.name.to_string());
            }
        }
        self.scopes.push(names);
        walk::walk_catch_clause(self, clause);
        self.scopes.pop();
    }

    fn visit_for_statement(&mut self, statement: &ForStatement<'a>) {
        let mut names = BTreeSet::new();
        if let Some(oxc_ast::ast::ForStatementInit::VariableDeclaration(decl)) = &statement.init {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.scopes.push(names);
        walk::walk_for_statement(self, statement);
        self.scopes.pop();
    }

    fn visit_for_in_statement(&mut self, statement: &ForInStatement<'a>) {
        let mut names = BTreeSet::new();
        if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &statement.left {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.scopes.push(names);
        walk::walk_for_in_statement(self, statement);
        self.scopes.pop();
    }

    fn visit_for_of_statement(&mut self, statement: &ForOfStatement<'a>) {
        let mut names = BTreeSet::new();
        if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &statement.left {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        self.scopes.push(names);
        walk::walk_for_of_statement(self, statement);
        self.scopes.pop();
    }

    fn visit_object_property(&mut self, property: &ObjectProperty<'a>) {
        if property.shorthand {
            if let Expression::Identifier(id) = &property.value {
                self.note_identifier(id.name.as_str());
            }
            return;
        }
        if property.key.is_computed() {
            self.visit_property_key(&property.key);
        }
        self.visit_expression(&property.value);
    }

    fn visit_static_member_expression(&mut self, member: &StaticMemberExpression<'a>) {
        self.visit_expression(&member.object);
    }

    fn visit_private_field_expression(&mut self, member: &PrivateFieldExpression<'a>) {
        self.visit_expression(&member.object);
    }

    fn visit_identifier_reference(&mut self, id: &IdentifierReference<'a>) {
        self.note_identifier(id.name.as_str());
    }
}

fn parameter_names(parameters: &FormalParameters<'_>) -> BTreeSet<String> {
    parameters
        .items
        .iter()
        .flat_map(|parameter| parameter.pattern.get_binding_identifiers())
        .map(|id| id.name.to_string())
        .chain(
            parameters
                .rest
                .iter()
                .flat_map(|rest| rest.rest.argument.get_binding_identifiers())
                .map(|id| id.name.to_string()),
        )
        .collect()
}

fn block_declared_names(statements: &[Statement<'_>]) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    for statement in statements {
        match statement {
            Statement::VariableDeclaration(decl) => {
                for declarator in &decl.declarations {
                    for id in declarator.id.get_binding_identifiers() {
                        names.insert(id.name.to_string());
                    }
                }
            }
            Statement::FunctionDeclaration(func) => {
                if let Some(id) = &func.id {
                    names.insert(id.name.to_string());
                }
            }
            Statement::ClassDeclaration(class) => {
                if let Some(id) = &class.id {
                    names.insert(id.name.to_string());
                }
            }
            _ => {}
        }
    }
    names
}

fn collect_var_names_in_statements(statements: &[Statement<'_>], names: &mut BTreeSet<String>) {
    for statement in statements {
        collect_var_names_in_statement(statement, names);
    }
}

fn collect_var_names_in_statement(statement: &Statement<'_>, names: &mut BTreeSet<String>) {
    match statement {
        Statement::VariableDeclaration(decl) if decl.kind == VariableDeclarationKind::Var => {
            for declarator in &decl.declarations {
                for id in declarator.id.get_binding_identifiers() {
                    names.insert(id.name.to_string());
                }
            }
        }
        Statement::BlockStatement(block) => collect_var_names_in_statements(&block.body, names),
        Statement::IfStatement(stmt) => {
            collect_var_names_in_statement(&stmt.consequent, names);
            if let Some(alt) = &stmt.alternate {
                collect_var_names_in_statement(alt, names);
            }
        }
        Statement::ForStatement(stmt) => {
            if let Some(oxc_ast::ast::ForStatementInit::VariableDeclaration(decl)) = &stmt.init
                && decl.kind == VariableDeclarationKind::Var
            {
                for declarator in &decl.declarations {
                    for id in declarator.id.get_binding_identifiers() {
                        names.insert(id.name.to_string());
                    }
                }
            }
            collect_var_names_in_statement(&stmt.body, names);
        }
        Statement::ForInStatement(stmt) => {
            if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &stmt.left
                && decl.kind == VariableDeclarationKind::Var
            {
                for declarator in &decl.declarations {
                    for id in declarator.id.get_binding_identifiers() {
                        names.insert(id.name.to_string());
                    }
                }
            }
            collect_var_names_in_statement(&stmt.body, names);
        }
        Statement::ForOfStatement(stmt) => {
            if let oxc_ast::ast::ForStatementLeft::VariableDeclaration(decl) = &stmt.left
                && decl.kind == VariableDeclarationKind::Var
            {
                for declarator in &decl.declarations {
                    for id in declarator.id.get_binding_identifiers() {
                        names.insert(id.name.to_string());
                    }
                }
            }
            collect_var_names_in_statement(&stmt.body, names);
        }
        Statement::WhileStatement(stmt) => collect_var_names_in_statement(&stmt.body, names),
        Statement::DoWhileStatement(stmt) => collect_var_names_in_statement(&stmt.body, names),
        Statement::SwitchStatement(stmt) => {
            for case in &stmt.cases {
                collect_var_names_in_statements(&case.consequent, names);
            }
        }
        Statement::TryStatement(stmt) => {
            collect_var_names_in_statements(&stmt.block.body, names);
            if let Some(handler) = &stmt.handler {
                collect_var_names_in_statements(&handler.body.body, names);
            }
            if let Some(finalizer) = &stmt.finalizer {
                collect_var_names_in_statements(&finalizer.body, names);
            }
        }
        Statement::LabeledStatement(stmt) => collect_var_names_in_statement(&stmt.body, names),
        Statement::WithStatement(stmt) => collect_var_names_in_statement(&stmt.body, names),
        Statement::ExportDeclaration(decl) => {
            if let Declaration::VariableDeclaration(v) = &decl.declaration
                && v.kind == VariableDeclarationKind::Var
            {
                for declarator in &v.declarations {
                    for id in declarator.id.get_binding_identifiers() {
                        names.insert(id.name.to_string());
                    }
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{PackageContext, analyze_component_module};

    fn sample_env(source: &str) -> LoweringEnv {
        let package = PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        };
        let module = analyze_component_module(source, "probe.wc.tsx", &package)
            .expect("test component should analyze");
        LoweringEnv::new(&module, &[])
    }

    #[test]
    fn lowers_direct_reactive_calls_without_escaping_accessors() {
        let env = sample_env(
            r#"
            import { computed, event, state } from "@naos-ui/core";
            export function Probe({ label = "hi" }) {
              const count = state(0);
              const doubled = computed(() => count() * 2);
              const changed = event<number>("changed");
              return <button>{label}: {doubled()}</button>;
            }
            "#,
        );
        let usage = RefCell::new(LoweringUsage::default());
        let lowered = env.lower(
            "(() => { count.set(count() + 1); count.update((n) => n + doubled()); changed.emit(count()); return changed.eventName; })()",
            &[],
            &usage,
        );
        assert!(lowered.code.contains("this.#setS0(this.#s0 + 1)"));
        assert!(
            lowered
                .code
                .contains("this.#updateS0((n) => n + this.#c0())")
        );
        assert!(lowered.code.contains("this.#emit0(this.#s0)"));
        assert!(lowered.code.contains("\"changed\""));
        assert!(!lowered.uses_self_alias);
        let usage = usage.borrow();
        assert!(usage.states_escaped.is_empty());
        assert!(usage.computeds_escaped.is_empty());
        assert!(usage.events_escaped.is_empty());
        assert!(usage.states_set.contains(&0));
        assert!(usage.states_update.contains(&0));
        assert!(usage.events_emitted.contains(&0));
    }

    #[test]
    fn respects_lexical_shadowing_destructuring_object_keys_and_member_access() {
        let env = sample_env(
            r#"
            import { state } from "@naos-ui/core";
            export function Probe({ label = "hi" }) {
              const count = state(0);
              return <div>{label} {count()}</div>;
            }
            "#,
        );
        let usage = RefCell::new(LoweringUsage::default());
        let lowered = env.lower(
            "(() => { \
                const a = { count: 1, label }; \
                const b = obj.count + obj.label; \
                const c = ((count) => count + 1)(5); \
                let d = 0; \
                { const { count } = obj; d += count; } \
                { const { x: count } = obj; d += count; } \
                { const [label] = arr; d += label.length; } \
                return [a, b, c, d, count(), label]; \
            })()",
            &[],
            &usage,
        );
        // Non-shorthand object key `count: 1` stays intact; shorthand `label` expands.
        assert!(
            lowered
                .code
                .contains("{ count: 1, label: this.#props.label }")
        );
        // Member accesses stay untouched.
        assert!(lowered.code.contains("obj.count + obj.label"));
        // Parameter & destructuring shadows stay untouched.
        assert!(lowered.code.contains("((count) => count + 1)(5)"));
        assert!(
            lowered
                .code
                .contains("{ const { count } = obj; d += count; }")
        );
        assert!(
            lowered
                .code
                .contains("{ const { x: count } = obj; d += count; }")
        );
        assert!(
            lowered
                .code
                .contains("{ const [label] = arr; d += label.length; }")
        );
        // Outer references outside shadowed blocks are still lowered.
        assert!(
            lowered
                .code
                .contains("[a, b, c, d, this.#s0, this.#props.label]")
        );
        assert!(usage.borrow().states_escaped.is_empty());
    }

    #[test]
    fn rebinds_receiver_inside_regular_functions_and_detects_escaping_accessors() {
        let env = sample_env(
            r#"
            import { computed, event, state } from "@naos-ui/core";
            export function Probe() {
              const count = state(0);
              const doubled = computed(() => count() * 2);
              const changed = event<number>("changed");
              return <div>{doubled()}</div>;
            }
            "#,
        );
        let usage = RefCell::new(LoweringUsage::default());
        let lowered = env.lower(
            "(() => { \
                function readLater() { return count() + doubled(); } \
                helper(count, changed); \
                return readLater(); \
            })()",
            &[],
            &usage,
        );
        assert!(lowered.uses_self_alias);
        assert!(lowered.code.contains("__naosSelf.#s0 + __naosSelf.#c0()"));
        assert!(
            lowered
                .code
                .contains("helper(this.#accS0(), this.#accE0())")
        );
        let usage = usage.borrow();
        assert!(usage.states_escaped.contains(&0));
        assert!(usage.events_escaped.contains(&0));
        assert!(usage.computeds_escaped.is_empty());
    }

    #[test]
    fn guards_asi_when_parenthesized_lowering_starts_a_semicolonless_statement() {
        let package = PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        };
        let module = analyze_component_module(
            r#"
            export function Probe({ onSelect }: { onSelect?: (x: number) => void } = {}) {
              let dialog = null as HTMLDialogElement | null
              return <dialog ref={dialog} />
            }
            "#,
            "asi-probe.wc.tsx",
            &package,
        )
        .expect("sample component should analyze");
        let env = LoweringEnv::new(&module, &[String::from("dialog")]);
        let usage = RefCell::new(LoweringUsage::default());
        let lowered = env.lower(
            "(event) => {\n\
                event.preventDefault()\n\
                dialog.requestClose()\n\
                const x = { a: 1 }\n\
                onSelect?.(x.a)\n\
                if (x.a) onSelect?.(2)\n\
            }",
            &[],
            &usage,
        );
        // Preceding statements without `;` must not merge with leading `(`.
        assert!(
            lowered
                .code
                .contains("event.preventDefault()\n;(this.#refs.dialog ?? null).requestClose()"),
            "unexpected lowered output:\n{}",
            lowered.code
        );
        assert!(
            lowered
                .code
                .contains("const x = { a: 1 }\n;(0, this.#props.onSelect)?.(x.a)"),
            "unexpected lowered output:\n{}",
            lowered.code
        );
        // Single-statement `if` consequent must NOT get a stray leading `;`.
        assert!(
            lowered
                .code
                .contains("if (x.a) (0, this.#props.onSelect)?.(2)"),
            "unexpected lowered output:\n{}",
            lowered.code
        );
    }

    #[test]
    fn parses_a_fragment_once_per_pass_with_its_captures() {
        let env = sample_env(
            r#"
            import { effect, state } from "@naos-ui/core";
            export function Probe({ label = "x" }: { label?: string }) {
              const count = state(0);
              effect(() => { count(); });
              return <p>{label}{count()}</p>;
            }
            "#,
        );
        let source = "() => { const read = () => label; count.set(read().length); }";
        let usage = RefCell::new(LoweringUsage::default());
        let parsed_before = PARSED_FRAGMENTS.get();

        let (first, captured) = env.lower_capturing(source, &[], true, &usage);
        let (again, captured_again) = env.lower_capturing(source, &[], true, &usage);

        assert_eq!(PARSED_FRAGMENTS.get() - parsed_before, 1);
        assert_eq!(captured, BTreeSet::from(["label".to_owned()]));
        assert_eq!(captured, captured_again);
        assert!(first.code.contains("const read = () => label;"));
        assert_eq!(first.code, again.code);
        assert_eq!(usage.borrow().states_set, BTreeSet::from([0]));

        // Another scope or a plain lowering is another result.
        assert_eq!(
            env.lower(source, &["count"], &usage)
                .code
                .matches("count.set")
                .count(),
            1
        );
        assert!(!env.lower(source, &[], &usage).code.contains("=> label"));
        // A fresh pass records its own usage instead of reusing the other one's.
        let next = RefCell::new(LoweringUsage::default());
        let _ = env.lower_capturing(source, &[], true, &next);
        assert_eq!(next.borrow().states_set, BTreeSet::from([0]));
    }
}
