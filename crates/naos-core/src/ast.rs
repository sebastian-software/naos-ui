use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use oxc_allocator::Allocator;
use oxc_ast::AstKind;
use oxc_ast::ast::{
    Argument, ArrowFunctionExpression, BinaryExpression, BindingIdentifier, BindingPattern,
    CallExpression, Declaration, ExportDefaultDeclarationKind, Expression, Function, FunctionBody,
    IdentifierReference, ImportDeclarationSpecifier, ImportOrExportKind, JSXAttributeItem,
    JSXAttributeValue, JSXChild, JSXElement, JSXExpression, ModuleExportName, ObjectPropertyKind,
    Program, PropertyKey, Statement, VariableDeclarationKind,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType, Span};

use crate::codegen::{
    HandlerMeta, IdentifierUse, StaticExpr, element_has_named_attribute, handler_meta_from_ast,
    has_spread_attribute, identifier_uses_from_arguments, identifier_uses_from_expression,
    identifier_uses_from_statements, lower_static_expr, merge_pure_calls, static_role,
    static_style_object_entries_from_ast, validate_child_expression_ast,
};
use crate::error::{
    CompilerError, CompilerResult, DIAGNOSTIC_CODE_NESTING_TOO_DEEP, DIAGNOSTIC_CODE_RESERVED_NAME,
    DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS, DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
    DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK, DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER,
    DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER, DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
    DIAGNOSTIC_CODE_UNSUPPORTED_SETUP_STATEMENT, DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
    DIAGNOSTIC_HINT_COMPONENT_OPTIONS, DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
    DIAGNOSTIC_HINT_EFFECT_CALLBACK, DIAGNOSTIC_HINT_EVENT_HANDLER, DIAGNOSTIC_HINT_FACTORY_RESULT,
    DIAGNOSTIC_HINT_FORM_CONTROL_DISABLED, DIAGNOSTIC_HINT_FUNCTION_COMPONENT,
    DIAGNOSTIC_HINT_INSTANCE_SETUP, DIAGNOSTIC_HINT_LIFECYCLE_CALLBACK, DIAGNOSTIC_HINT_LISTS,
    DIAGNOSTIC_HINT_MODULE_CODE, DIAGNOSTIC_HINT_NESTING_DEPTH, DIAGNOSTIC_HINT_RESERVED_NAME,
    DIAGNOSTIC_HINT_SETUP_STATEMENT, DIAGNOSTIC_HINT_SINGLE_ROOT, DIAGNOSTIC_HINT_VIRTUAL_NUMBER,
    ParseErrorDetail, removed_authoring_api_with_span, unsupported, unsupported_with_code,
    unsupported_with_code_and_span,
};
use crate::model::{
    AttributeValue, ComponentImport, ComponentOptions, ComputedDefinition, DiagnosticSpan,
    EffectDefinition, EventDefinition, EventDispatchOptions, FormControlDefinition,
    InspectDefinition, KeyedSelectorDefinition, LifecycleCallbackDefinition, ModuleStatement,
    PropReflection, RuntimeImport, StateDefinition, StateKind, StyleImport, TemplateAttribute,
    TemplateChild, TemplateElement, TemplateEventHandler, TemplateList, TemplateListKey,
    TemplateListKind, TemplateListMotion, TemplateListVirtual, TemplateListVirtualAnchor,
    TemplateListVirtualAxis, TemplateListVirtualLayout, TemplateListVirtualNumber,
    TemplateListVirtualScaled, TemplateListVirtualScroller,
};
use crate::naming::{event_name_from_attribute, is_pascal_case_identifier};
use crate::props::{AstFunctionProp, lower_function_props};
use crate::source_map::collect_jsx_expression_spans;
use crate::static_number::StaticBindings;
use crate::strip_types::TypeErasurePlan;

/// Controls which AST-derived metadata is extracted during the single OXC parse.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AnalysisMode {
    /// Extract all metadata needed for client JS codegen (and optionally source maps).
    Codegen {
        /// Whether to collect JSX expression spans for source-map generation.
        sourcemap: bool,
    },
    /// Extract only static expression trees needed for DSD prerendering.
    Prerender,
    /// Extract only the structural `ComponentModule` IR.
    ModuleOnly,
}

impl AnalysisMode {
    const fn collect_codegen_metadata(self) -> bool {
        matches!(self, Self::Codegen { .. })
    }

    const fn collect_static_exprs(self) -> bool {
        matches!(self, Self::Prerender)
    }

    const fn collect_type_erasure(self) -> bool {
        matches!(self, Self::Codegen { .. })
    }

    const fn collect_jsx_spans(self) -> bool {
        matches!(self, Self::Codegen { sourcemap: true })
    }
}

/// Single-parse AST-derived metadata attached alongside a lowered module so
/// code generation, dependency analysis, DSD evaluation, and source maps never
/// re-parse the file or its sub-expressions.
#[derive(Debug, Clone)]
pub(crate) struct AstMetadata {
    /// Analysis mode that populated this metadata.
    mode: AnalysisMode,
    /// Byte spans of non-empty JSX expression containers for `source_map.rs`.
    pub(crate) jsx_expression_spans: Vec<(usize, usize)>,
    /// Pre-computed TypeScript erasure plan from the single OXC parse.
    pub(crate) type_erasure: TypeErasurePlan,
    /// Pre-computed identifier uses keyed by expression source string.
    pub(crate) identifier_uses: HashMap<String, Vec<IdentifierUse>>,
    /// Pre-computed identifier uses for `effect()` bodies keyed by callback source.
    pub(crate) effect_identifier_uses: HashMap<String, Vec<IdentifierUse>>,
    /// Pre-computed event handler metadata (`takes_signal`, `call_shape`).
    pub(crate) handler_meta: HashMap<String, HandlerMeta>,
    /// Pre-computed static `style={...}` object entries.
    pub(crate) style_entries: HashMap<String, Option<Vec<(String, String)>>>,
    /// Trimmed child expressions already validated as JSX-free from the OXC AST.
    pub(crate) validated_child_expressions: HashSet<String>,
    /// Pre-lowered static-evaluable expression trees for DSD prerendering.
    pub(crate) static_exprs: HashMap<String, Option<StaticExpr>>,
    /// Module constants and imports that `<For virtual>` options can read.
    static_bindings: StaticBindings,
}

/// Records the uses of one occurrence of an expression. Repeated text is
/// analyzed again only when a purity annotation could differ.
fn record_uses(
    recorded: &mut HashMap<String, Vec<IdentifierUse>>,
    key: &str,
    collect: impl FnOnce() -> Vec<IdentifierUse>,
) {
    if key.is_empty() {
        return;
    }
    match recorded.get_mut(key) {
        Some(uses) if uses.iter().any(|identifier| identifier.is_pure_call) => {
            merge_pure_calls(uses, &collect());
        }
        Some(_) => {}
        None => {
            recorded.insert(key.to_owned(), collect());
        }
    }
}

impl Default for AstMetadata {
    fn default() -> Self {
        Self::new(AnalysisMode::Codegen { sourcemap: true })
    }
}

impl AstMetadata {
    fn new(mode: AnalysisMode) -> Self {
        Self {
            mode,
            jsx_expression_spans: Vec::new(),
            type_erasure: TypeErasurePlan::default(),
            identifier_uses: HashMap::new(),
            effect_identifier_uses: HashMap::new(),
            handler_meta: HashMap::new(),
            style_entries: HashMap::new(),
            validated_child_expressions: HashSet::new(),
            static_exprs: HashMap::new(),
            static_bindings: StaticBindings::default(),
        }
    }

    pub(crate) fn record_identifier_uses(&mut self, key: &str, expression: &Expression<'_>) {
        if !self.mode.collect_codegen_metadata() {
            return;
        }
        record_uses(&mut self.identifier_uses, key.trim(), || {
            identifier_uses_from_expression(expression)
        });
    }

    pub(crate) fn record_effect_uses(
        &mut self,
        callback_key: &str,
        arrow: &ArrowFunctionExpression<'_>,
    ) {
        if !self.mode.collect_codegen_metadata() {
            return;
        }
        record_uses(&mut self.effect_identifier_uses, callback_key, || {
            if let Some(expression) = arrow.get_expression() {
                identifier_uses_from_expression(expression)
            } else if let Some(body) = arrow.get_function_body() {
                identifier_uses_from_statements(&body.statements)
            } else {
                Vec::new()
            }
        });
    }

    pub(crate) fn record_arguments_uses(&mut self, key: &str, arguments: &[Argument<'_>]) {
        if !self.mode.collect_codegen_metadata() {
            return;
        }
        record_uses(&mut self.identifier_uses, key.trim(), || {
            identifier_uses_from_arguments(arguments)
        });
    }

    pub(crate) fn record_handler_meta(&mut self, key: &str, expression: &Expression<'_>) {
        if !self.mode.collect_codegen_metadata() {
            return;
        }
        if !key.trim().is_empty() && !self.handler_meta.contains_key(key) {
            self.handler_meta
                .insert(key.to_owned(), handler_meta_from_ast(expression));
        }
    }

    pub(crate) fn record_style_entries(
        &mut self,
        key: &str,
        source: &str,
        erasure: &TypeErasurePlan,
        expression: &Expression<'_>,
    ) {
        if !self.mode.collect_codegen_metadata() {
            return;
        }
        if !self.style_entries.contains_key(key) {
            self.style_entries.insert(
                key.to_owned(),
                static_style_object_entries_from_ast(source, erasure, expression),
            );
        }
    }

    pub(crate) fn record_validated_child(&mut self, key: &str) {
        if matches!(self.mode, AnalysisMode::ModuleOnly) {
            return;
        }
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            self.validated_child_expressions.insert(trimmed.to_owned());
        }
    }

    pub(crate) fn record_static_expr(&mut self, key: &str, expression: &Expression<'_>) {
        if !self.mode.collect_static_exprs() {
            return;
        }
        let trimmed = key.trim();
        if !trimmed.is_empty() && !self.static_exprs.contains_key(trimmed) {
            self.static_exprs
                .insert(trimmed.to_owned(), lower_static_expr(expression));
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SourceSpan {
    pub(crate) start: usize,
    pub(crate) end: usize,
}

impl SourceSpan {
    pub(crate) const fn from_oxc(span: Span) -> Self {
        Self {
            start: span.start as usize,
            end: span.end as usize,
        }
    }

    pub(crate) const fn to_diagnostic(self) -> DiagnosticSpan {
        DiagnosticSpan {
            start: self.start,
            end: self.end,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub(crate) struct AstComponentSemantics {
    pub(crate) states: Vec<StateDefinition>,
    pub(crate) form_controls: Vec<FormControlDefinition>,
    /// Span of the `disabled` option of `formControl()`. `parse.rs` checks the
    /// prop it names, whose kind is not known here.
    pub(crate) form_disabled_span: Option<DiagnosticSpan>,
    pub(crate) computed: Vec<ComputedDefinition>,
    pub(crate) keyed_selectors: Vec<KeyedSelectorDefinition>,
    pub(crate) effects: Vec<EffectDefinition>,
    pub(crate) inspects: Vec<InspectDefinition>,
    pub(crate) connected_callbacks: Vec<LifecycleCallbackDefinition>,
    pub(crate) disconnected_callbacks: Vec<LifecycleCallbackDefinition>,
    pub(crate) events: Vec<EventDefinition>,
    pub(crate) uses_host_helpers: bool,
    pub(crate) template: Option<TemplateElement>,
}

#[derive(Debug, Clone)]
pub(crate) struct AstFunctionComponent {
    pub(crate) name: String,
    pub(crate) name_span: DiagnosticSpan,
    pub(crate) props: Vec<AstFunctionProp>,
    pub(crate) semantics: AstComponentSemantics,
}

#[derive(Debug, Default)]
pub(crate) struct AstModuleFacts {
    pub(crate) component_options: ComponentOptions,
    /// `(prop_name, span)` entries collected from `options.reflect = [...]` for
    /// spanned validation against declared props in `parse.rs`.
    pub(crate) reflect_entry_spans: Vec<(String, DiagnosticSpan)>,
    pub(crate) component_imports: Vec<ComponentImport>,
    pub(crate) runtime_imports: Vec<RuntimeImport>,
    pub(crate) module_statements: Vec<ModuleStatement>,
    pub(crate) style_imports: Vec<StyleImport>,
    pub(crate) function_components: Vec<AstFunctionComponent>,
    pub(crate) clx_local: Option<String>,
    /// `(imported, local)` value imports from `@naos-ui/core`.
    pub(crate) core_locals: Vec<(String, String)>,
    /// Single-parse AST-derived metadata for codegen, DSD, and source maps.
    pub(crate) metadata: AstMetadata,
}

pub(crate) fn analyze_module(
    source: &str,
    filename: &str,
    mode: AnalysisMode,
) -> CompilerResult<AstModuleFacts> {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(filename).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Parser::new(&allocator, source, source_type).parse();

    if !parsed.diagnostics.is_empty() {
        let messages = parsed
            .diagnostics
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(", ");
        let errors = parsed
            .diagnostics
            .iter()
            .map(|error| {
                let label = error
                    .labels
                    .iter()
                    .find(|label| label.primary())
                    .or_else(|| error.labels.first());
                ParseErrorDetail {
                    message: error.message.to_string(),
                    // Label text mostly repeats the message, so only
                    // OXC's help text becomes the hint.
                    hint: error.help.as_ref().map(ToString::to_string),
                    span: label.map(|label| DiagnosticSpan {
                        start: label.offset() as usize,
                        end: label.offset() as usize + label.len() as usize,
                    }),
                }
            })
            .collect();

        return Err(CompilerError::ParseModuleSource {
            filename: filename.to_owned(),
            messages,
            errors,
        });
    }

    reject_excessive_nesting(&parsed.program)?;
    reject_removed_apis_in_program(&parsed.program)?;
    reject_reserved_names(&parsed.program)?;
    let type_erasure = if mode.collect_type_erasure() {
        TypeErasurePlan::from_program(source, &parsed.program)
    } else {
        TypeErasurePlan::default()
    };
    let jsx_expression_spans = if mode.collect_jsx_spans() {
        collect_jsx_expression_spans(&parsed.program)
    } else {
        Vec::new()
    };
    AstAnalyzer::new(
        source,
        &parsed.program,
        mode,
        type_erasure,
        jsx_expression_spans,
    )
    .analyze()
}

/// Deepest syntax-tree nesting the compiler accepts. Analysis, code
/// generation, and DSD rendering recurse once per level, so unbounded input
/// would overflow the native or WASM stack and take the host process down.
const MAX_AST_DEPTH: usize = 1000;

fn reject_excessive_nesting(program: &Program<'_>) -> CompilerResult<()> {
    let mut guard = NestingDepthGuard::default();
    guard.visit_program(program);
    match guard.exceeded_at {
        Some(span) => Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_NESTING_TOO_DEEP,
            format!("Markup or expressions are nested more than {MAX_AST_DEPTH} levels deep."),
            DIAGNOSTIC_HINT_NESTING_DEPTH,
            SourceSpan::from_oxc(span).to_diagnostic(),
        )),
        None => Ok(()),
    }
}

#[derive(Default)]
struct NestingDepthGuard {
    depth: usize,
    #[cfg(test)]
    max_depth: usize,
    exceeded_at: Option<Span>,
}

impl<'a> Visit<'a> for NestingDepthGuard {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        self.depth += 1;
        #[cfg(test)]
        {
            self.max_depth = self.max_depth.max(self.depth);
        }
        if self.depth > MAX_AST_DEPTH && self.exceeded_at.is_none() {
            self.exceeded_at = Some(kind.span());
        }
    }

    fn leave_node(&mut self, _kind: AstKind<'a>) {
        self.depth = self.depth.saturating_sub(1);
    }

    // Stop descending once the limit is hit, so the guard itself stays
    // within the stack the parser already used.
    fn visit_expression(&mut self, expression: &Expression<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_expression(self, expression);
        }
    }

    fn visit_statement(&mut self, statement: &Statement<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_statement(self, statement);
        }
    }

    fn visit_jsx_child(&mut self, child: &JSXChild<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_jsx_child(self, child);
        }
    }

    fn visit_ts_type(&mut self, ts_type: &oxc_ast::ast::TSType<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_type(self, ts_type);
        }
    }

    fn visit_binding_pattern(&mut self, pattern: &BindingPattern<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_binding_pattern(self, pattern);
        }
    }

    fn visit_assignment_target(&mut self, target: &oxc_ast::ast::AssignmentTarget<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_assignment_target(self, target);
        }
    }

    fn visit_simple_assignment_target(
        &mut self,
        target: &oxc_ast::ast::SimpleAssignmentTarget<'a>,
    ) {
        if self.exceeded_at.is_none() {
            walk::walk_simple_assignment_target(self, target);
        }
    }

    fn visit_jsx_member_expression(&mut self, expression: &oxc_ast::ast::JSXMemberExpression<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_jsx_member_expression(self, expression);
        }
    }

    fn visit_jsx_element(&mut self, element: &JSXElement<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_jsx_element(self, element);
        }
    }

    // Dotted type names and namespaces parse in a loop but nest in the tree.
    fn visit_ts_type_name(&mut self, name: &oxc_ast::ast::TSTypeName<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_type_name(self, name);
        }
    }

    fn visit_ts_import_type_qualifier(
        &mut self,
        qualifier: &oxc_ast::ast::TSImportTypeQualifier<'a>,
    ) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_import_type_qualifier(self, qualifier);
        }
    }

    fn visit_ts_external_module_declaration(
        &mut self,
        declaration: &oxc_ast::ast::TSExternalModuleDeclaration<'a>,
    ) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_external_module_declaration(self, declaration);
        }
    }

    fn visit_ts_namespace_declaration(
        &mut self,
        declaration: &oxc_ast::ast::TSNamespaceDeclaration<'a>,
    ) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_namespace_declaration(self, declaration);
        }
    }

    fn visit_ts_global_declaration(&mut self, declaration: &oxc_ast::ast::TSGlobalDeclaration<'a>) {
        if self.exceeded_at.is_none() {
            walk::walk_ts_global_declaration(self, declaration);
        }
    }
}

struct AstAnalyzer<'a, 'program> {
    source: &'a str,
    program: &'program Program<'a>,
    mode: AnalysisMode,
    type_erasure: TypeErasurePlan,
    jsx_expression_spans: Vec<(usize, usize)>,
}

impl<'a, 'program> AstAnalyzer<'a, 'program> {
    const fn new(
        source: &'a str,
        program: &'program Program<'a>,
        mode: AnalysisMode,
        type_erasure: TypeErasurePlan,
        jsx_expression_spans: Vec<(usize, usize)>,
    ) -> Self {
        Self {
            source,
            program,
            mode,
            type_erasure,
            jsx_expression_spans,
        }
    }

    fn analyze(self) -> CompilerResult<AstModuleFacts> {
        let mut facts = AstModuleFacts {
            metadata: AstMetadata::new(self.mode),
            ..AstModuleFacts::default()
        };
        let mut module_code = Vec::new();
        for statement in &self.program.body {
            if self.capture_statement(statement, &mut facts)? {
                module_code.push(statement);
            }
        }
        // Without a component the caller reports that instead.
        if let Some(component) = facts.function_components.first() {
            let component_name = component.name.clone();
            for statement in module_code {
                if let Some(source) = module_statement_source(
                    self.source,
                    &self.type_erasure,
                    statement,
                    &component_name,
                    &facts.core_locals,
                )? {
                    facts.module_statements.push(ModuleStatement { source });
                }
            }
            if let Some(function) = self.program.body.iter().find_map(component_function) {
                check_component_code(function, &component_name, &facts.core_locals)?;
            }
        }
        facts.metadata.type_erasure = self.type_erasure;
        facts.metadata.jsx_expression_spans = self.jsx_expression_spans;
        Ok(facts)
    }

    /// Captures the module facts `statement` declares. Returns whether it is
    /// other module code, which the generated module keeps (#221).
    fn capture_statement(
        &self,
        statement: &Statement<'a>,
        facts: &mut AstModuleFacts,
    ) -> CompilerResult<bool> {
        match statement {
            Statement::ImportDeclaration(import) => {
                capture_component_imports(import, facts);
                capture_style_imports(import, facts);
                capture_core_helper_imports(import, facts);
                capture_runtime_import(self.source, &self.type_erasure, import, facts)?;
            }
            Statement::ExportDeclaration(export) => match &export.declaration {
                Declaration::FunctionDeclaration(function) if is_component_function(function) => {
                    push_function_component(
                        self.source,
                        self.program,
                        &self.type_erasure,
                        function,
                        facts,
                    )?;
                }
                Declaration::VariableDeclaration(declaration)
                    if declares_component_options(declaration) =>
                {
                    capture_exported_component_options(
                        self.source,
                        &self.type_erasure,
                        declaration,
                        facts,
                    )?;
                }
                _ => return Ok(true),
            },
            Statement::ExportDefaultDeclaration(export) => {
                if let ExportDefaultDeclarationKind::FunctionDeclaration(function) =
                    &export.declaration
                    && is_component_function(function)
                {
                    push_function_component(
                        self.source,
                        self.program,
                        &self.type_erasure,
                        function,
                        facts,
                    )?;
                } else {
                    return Ok(true);
                }
            }
            _ => return Ok(true),
        }
        Ok(false)
    }
}

/// Whether `function` is the exported component: a PascalCase function with
/// a body. Other exported functions stay module code.
fn is_component_function(function: &Function<'_>) -> bool {
    function.body.is_some()
        && function
            .id
            .as_ref()
            .is_some_and(|identifier| is_pascal_case_identifier(identifier.name.as_str()))
}

/// The exported component a statement declares.
fn component_function<'p, 'a>(statement: &'p Statement<'a>) -> Option<&'p Function<'a>> {
    let function = match statement {
        Statement::ExportDeclaration(export) => match &export.declaration {
            Declaration::FunctionDeclaration(function) => function,
            _ => return None,
        },
        Statement::ExportDefaultDeclaration(export) => match &export.declaration {
            ExportDefaultDeclarationKind::FunctionDeclaration(function) => function,
            _ => return None,
        },
        _ => return None,
    };
    is_component_function(function).then_some(function)
}

/// Helpers of `@naos-ui/core` that the compiler only reads as a statement of
/// the component body. The generated module does not import them.
const SETUP_HELPERS: [&str; 8] = [
    "state",
    "computed",
    "event",
    "formControl",
    "effect",
    "inspect",
    "onConnected",
    "onDisconnected",
];

/// Rejects setup helpers in a callback, in the template or in another call,
/// where they would throw a `ReferenceError`, and assignments to refs.
/// `capture_body_statement()` has already checked the calls that are
/// statements of the component body.
fn check_component_code(
    function: &Function<'_>,
    component_name: &str,
    core_locals: &[(String, String)],
) -> CompilerResult<()> {
    let mut setup_calls = Vec::new();
    let mut keep_call = |expression: &Expression<'_>| {
        if let Expression::CallExpression(call) = expression {
            setup_calls.push(call.callee.span());
        }
    };
    for statement in function.body.iter().flat_map(|body| &body.statements) {
        match statement {
            Statement::VariableDeclaration(declaration) => {
                for declarator in &declaration.declarations {
                    declarator.init.iter().for_each(&mut keep_call);
                }
            }
            Statement::ExpressionStatement(statement) => keep_call(&statement.expression),
            _ => {}
        }
    }
    ScopedReferenceChecker::new(component_name, core_locals, Some(setup_calls))
        .check(|checker| checker.visit_function(function, oxc_syntax::scope::ScopeFlags::Function))
}

/// Source of a module-scope statement the generated module keeps, or `None`
/// for type-only statements and for `export default <Component>`, which the
/// generated default export already provides.
fn module_statement_source(
    source: &str,
    erasure: &TypeErasurePlan,
    statement: &Statement<'_>,
    component_name: &str,
    core_locals: &[(String, String)],
) -> CompilerResult<Option<String>> {
    let class_name = format!("{component_name}Element");
    let declaration = match statement {
        Statement::ExportDeclaration(export) => Some(&export.declaration),
        Statement::ExportNamedDeclaration(export) => {
            if export.export_kind == ImportOrExportKind::Type {
                return Ok(None);
            }
            for specifier in &export.specifiers {
                if specifier.export_kind != ImportOrExportKind::Type {
                    reject_generated_export_name(
                        &specifier.exported,
                        component_name,
                        specifier.span,
                    )?;
                }
            }
            None
        }
        Statement::ExportFromDeclaration(export) => {
            if export.export_kind == ImportOrExportKind::Type {
                return Ok(None);
            }
            for specifier in &export.specifiers {
                if specifier.export_kind != ImportOrExportKind::Type {
                    reject_generated_export_name(
                        &specifier.exported,
                        component_name,
                        specifier.span,
                    )?;
                }
            }
            None
        }
        Statement::ExportAllDeclaration(export) => {
            if export.export_kind == ImportOrExportKind::Type {
                return Ok(None);
            }
            if let Some(exported) = &export.exported {
                reject_generated_export_name(exported, component_name, export.span)?;
            }
            None
        }
        Statement::TSNamespaceExportDeclaration(_) | Statement::EmptyStatement(_) => {
            return Ok(None);
        }
        Statement::ExportDefaultDeclaration(export) => {
            match &export.declaration {
                ExportDefaultDeclarationKind::TSInterfaceDeclaration(_) => return Ok(None),
                ExportDefaultDeclarationKind::FunctionDeclaration(function)
                    if function.body.is_none() =>
                {
                    return Ok(None);
                }
                ExportDefaultDeclarationKind::Identifier(identifier)
                    if identifier.name == component_name =>
                {
                    return Ok(None);
                }
                _ => {}
            }
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                format!(
                    "The default export of a .wc.tsx module is the compiled `{component_name}` element, so this default export can't be kept."
                ),
                DIAGNOSTIC_HINT_MODULE_CODE,
                SourceSpan::from_oxc(export.span).to_diagnostic(),
            ));
        }
        _ => statement.as_declaration(),
    };
    if let Some(declaration) = declaration {
        if declaration.declare()
            || declaration.is_type()
            || matches!(declaration, Declaration::FunctionDeclaration(function) if function.body.is_none())
        {
            return Ok(None);
        }
        // Only a module-scope binding can clash with the generated class;
        // nested scopes shadow it.
        let bound = match declaration {
            Declaration::VariableDeclaration(variables) => variables
                .declarations
                .iter()
                .flat_map(|declarator| declarator.id.get_binding_identifiers())
                .collect(),
            other => other.id().into_iter().collect::<Vec<_>>(),
        };
        if let Some(identifier) = bound
            .iter()
            .find(|identifier| identifier.name == class_name.as_str())
        {
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                format!(
                    "`{class_name}` is the name of the generated element class, so module code can't declare it."
                ),
                DIAGNOSTIC_HINT_MODULE_CODE,
                SourceSpan::from_oxc(identifier.span).to_diagnostic(),
            ));
        }
    }

    ScopedReferenceChecker::new(component_name, core_locals, None)
        .check(|checker| checker.visit_statement(statement))?;
    Ok(Some(
        erased_source_span(source, erasure, SourceSpan::from_oxc(statement.span()))?.into_owned(),
    ))
}

/// Rejects a module export named like one the generated module already
/// declares: `default` and the component's name.
fn reject_generated_export_name(
    exported: &ModuleExportName<'_>,
    component_name: &str,
    span: Span,
) -> CompilerResult<()> {
    let Some(name) = (match exported {
        ModuleExportName::IdentifierName(identifier) => Some(identifier.name.as_str()),
        ModuleExportName::IdentifierReference(identifier) => Some(identifier.name.as_str()),
        ModuleExportName::StringLiteral(literal) => literal.value.as_str(),
    }) else {
        return Ok(());
    };
    if name != "default" && name != component_name {
        return Ok(());
    }
    Err(unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
        format!(
            "The generated module already exports `{name}` for the compiled `{component_name}` element, so module code can't export it too."
        ),
        DIAGNOSTIC_HINT_MODULE_CODE,
        SourceSpan::from_oxc(span).to_diagnostic(),
    ))
}

/// Rejects code that would break once the component function becomes a
/// generated class: module code that uses the component or a helper of
/// `@naos-ui/core`, and misplaced setup helpers and assigned refs in the
/// component.
///
/// It runs twice over a statement: first to record which names each nested
/// scope binds, then to check references against the scopes that enclose
/// them, so a local `state` or `Card` shadows the module binding. Bindings of
/// the statement itself are module-scope and can't shadow an import or the
/// component, since redeclaring those doesn't parse.
struct ScopedReferenceChecker<'name> {
    /// Callees of the setup calls the compiler has captured. Set when it
    /// checks the component function instead of module code.
    setup_calls: Option<Vec<Span>>,
    component_name: &'name str,
    class_name: String,
    /// `(imported, local)` value imports from `@naos-ui/core`.
    core_locals: &'name [(String, String)],
    /// Nested scopes in visiting order, filled by the first pass.
    scopes: Vec<CheckerScope>,
    /// Indices into `scopes` of the enclosing scopes.
    scope_stack: Vec<usize>,
    next_scope: usize,
    collecting: bool,
    /// Whether the binding being visited is a `var`, which belongs to the
    /// nearest function scope. Each nested scope starts without it.
    var_binding: bool,
    /// `var_binding` of each enclosing scope, restored when it is left.
    saved_var_binding: Vec<bool>,
    /// Function scopes whose parameters are being visited. Parameter
    /// defaults don't see the body's declarations.
    in_params: Vec<usize>,
    /// The name of a class or function expression, which only its own scope
    /// binds.
    expression_name: Option<String>,
    /// The component's own `let` variables, which are all refs.
    refs: Vec<String>,
    error: Option<CompilerError>,
}

#[derive(Default)]
struct CheckerScope {
    is_function: bool,
    /// Names the parameter list binds (function scopes only).
    params: Vec<String>,
    /// Every name the scope binds, parameters included.
    names: Vec<String>,
}

impl<'name> ScopedReferenceChecker<'name> {
    fn new(
        component_name: &'name str,
        core_locals: &'name [(String, String)],
        setup_calls: Option<Vec<Span>>,
    ) -> Self {
        Self {
            setup_calls,
            component_name,
            class_name: format!("{component_name}Element"),
            core_locals,
            scopes: Vec::new(),
            scope_stack: Vec::new(),
            next_scope: 0,
            collecting: true,
            var_binding: false,
            saved_var_binding: Vec::new(),
            in_params: Vec::new(),
            expression_name: None,
            refs: Vec::new(),
            error: None,
        }
    }

    /// The first pass records what each nested scope binds, so hoisted
    /// bindings shadow references that come before them too.
    fn check(mut self, visit: impl Fn(&mut Self)) -> CompilerResult<()> {
        visit(&mut self);
        self.collecting = false;
        self.next_scope = 0;
        visit(&mut self);
        self.error.map_or(Ok(()), Err)
    }

    fn reject(&mut self, message: String, span: Span) {
        if !self.collecting && self.error.is_none() {
            self.error = Some(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                message,
                DIAGNOSTIC_HINT_MODULE_CODE,
                SourceSpan::from_oxc(span).to_diagnostic(),
            ));
        }
    }

    fn bind(&mut self, name: &str, scope: Option<usize>) {
        if self.collecting
            && let Some(scope) = scope
        {
            let in_params = self.in_params.last() == Some(&scope);
            let entry = &mut self.scopes[scope];
            if in_params {
                entry.params.push(name.to_owned());
            }
            entry.names.push(name.to_owned());
        }
    }

    fn current_scope(&self) -> Option<usize> {
        self.scope_stack.last().copied()
    }

    fn function_scope(&self) -> Option<usize> {
        self.scope_stack
            .iter()
            .rev()
            .copied()
            .find(|scope| self.scopes[*scope].is_function)
    }

    fn is_shadowed(&self, name: &str) -> bool {
        self.binding_scope(name).is_some()
    }

    /// The innermost enclosing scope that binds `name`.
    fn binding_scope(&self, name: &str) -> Option<usize> {
        self.scope_stack.iter().rev().copied().find(|scope| {
            let entry = &self.scopes[*scope];
            let names = if self.in_params.contains(scope) {
                &entry.params
            } else {
                &entry.names
            };
            names.iter().any(|bound| bound == name)
        })
    }

    /// The generated class keeps refs in a field that only it writes.
    fn check_ref_write(&mut self, identifier: &IdentifierReference<'_>) {
        let name = identifier.name.as_str();
        if !self.collecting
            && self.error.is_none()
            && self.refs.iter().any(|variable| variable == name)
            && self.binding_scope(name) == Some(COMPONENT_SCOPE)
        {
            self.error = Some(unsupported_setup_statement(
                format!(
                    "`{name}` is a ref, so only the compiler assigns it. Component code can read it."
                ),
                identifier.span,
            ));
        }
    }
}

/// The component function is the first scope a component check enters.
const COMPONENT_SCOPE: usize = 0;

impl<'a> Visit<'a> for ScopedReferenceChecker<'_> {
    fn enter_scope(
        &mut self,
        flags: oxc_syntax::scope::ScopeFlags,
        _scope_id: &std::cell::Cell<Option<oxc_syntax::scope::ScopeId>>,
    ) {
        let scope = self.next_scope;
        self.next_scope += 1;
        if self.collecting {
            self.scopes.push(CheckerScope {
                is_function: flags.intersects(
                    oxc_syntax::scope::ScopeFlags::Function
                        | oxc_syntax::scope::ScopeFlags::Arrow
                        | oxc_syntax::scope::ScopeFlags::ClassStaticBlock,
                ),
                ..CheckerScope::default()
            });
        }
        self.scope_stack.push(scope);
        self.saved_var_binding.push(self.var_binding);
        self.var_binding = false;
        if let Some(name) = self.expression_name.take()
            && self.collecting
        {
            // Unlike the body's declarations, parameter defaults see it too.
            self.scopes[scope].params.push(name.clone());
            self.scopes[scope].names.push(name);
        }
    }

    fn leave_scope(&mut self) {
        self.scope_stack.pop();
        self.var_binding = self.saved_var_binding.pop().unwrap_or(false);
    }

    fn visit_binding_identifier(&mut self, identifier: &oxc_ast::ast::BindingIdentifier<'a>) {
        let name = identifier.name.as_str();
        // Bound when the class scope opens, see `visit_class()`.
        if self.expression_name.as_deref() == Some(name) {
            return;
        }
        let scope = if self.var_binding {
            self.function_scope()
        } else {
            self.current_scope()
        };
        // A `var` outside any function is a module binding, which would
        // redeclare the generated class.
        if self.var_binding && scope.is_none() && name == self.class_name {
            self.reject(
                format!(
                    "`{}` is the name of the generated element class, so module code can't declare it.",
                    self.class_name
                ),
                identifier.span,
            );
        }
        self.bind(name, scope);
    }

    fn visit_variable_declaration(&mut self, declaration: &oxc_ast::ast::VariableDeclaration<'a>) {
        if self.collecting
            && self.setup_calls.is_some()
            && declaration.kind == VariableDeclarationKind::Let
            && self.current_scope() == Some(COMPONENT_SCOPE)
        {
            self.refs.extend(
                declaration
                    .declarations
                    .iter()
                    .filter_map(|declarator| binding_identifier_name(&declarator.id))
                    .map(str::to_owned),
            );
        }
        let saved = self.var_binding;
        for declarator in &declaration.declarations {
            self.var_binding = declaration.kind == VariableDeclarationKind::Var;
            self.visit_binding_pattern(&declarator.id);
            self.var_binding = saved;
            if let Some(init) = &declarator.init {
                self.visit_expression(init);
            }
        }
    }

    fn visit_simple_assignment_target(
        &mut self,
        target: &oxc_ast::ast::SimpleAssignmentTarget<'a>,
    ) {
        use oxc_ast::ast::SimpleAssignmentTarget;
        if let SimpleAssignmentTarget::AssignmentTargetIdentifier(identifier) = target {
            self.check_ref_write(identifier);
        } else if let Some(Expression::Identifier(identifier)) =
            // `(el as T) = x`
            target
                .get_expression()
                .map(Expression::get_inner_expression)
        {
            self.check_ref_write(identifier);
        }
        walk::walk_simple_assignment_target(self, target);
    }

    fn visit_assignment_target_property_identifier(
        &mut self,
        property: &oxc_ast::ast::AssignmentTargetPropertyIdentifier<'a>,
    ) {
        self.check_ref_write(&property.binding);
        walk::walk_assignment_target_property_identifier(self, property);
    }

    fn visit_formal_parameters(&mut self, params: &oxc_ast::ast::FormalParameters<'a>) {
        let scope = self.current_scope();
        if let Some(scope) = scope {
            self.in_params.push(scope);
        }
        walk::walk_formal_parameters(self, params);
        if scope.is_some() {
            self.in_params.pop();
        }
    }

    fn visit_function(&mut self, function: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
        // A declaration's name belongs to the enclosing scope, which in a
        // module (strict code) is the enclosing block, an expression's only to
        // the function's own scope. The walk binds a declaration's name in the
        // function's own scope too, which is harmless.
        if let Some(identifier) = &function.id {
            if function.is_declaration() {
                let scope = self.current_scope();
                self.bind(identifier.name.as_str(), scope);
            } else {
                self.expression_name = Some(identifier.name.as_str().to_owned());
            }
        }
        walk::walk_function(self, function, flags);
    }

    fn visit_class(&mut self, class: &oxc_ast::ast::Class<'a>) {
        // The walk visits the name before entering the class scope. A
        // declaration's name belongs to the enclosing scope, an expression's
        // only to the class's own scope.
        if let Some(identifier) = &class.id {
            if class.is_declaration() {
                let scope = self.current_scope();
                self.bind(identifier.name.as_str(), scope);
            } else {
                self.expression_name = Some(identifier.name.as_str().to_owned());
            }
        }
        walk::walk_class(self, class);
    }

    fn visit_jsx_element(&mut self, element: &JSXElement<'a>) {
        if self.setup_calls.is_some() {
            walk::walk_jsx_element(self, element);
            return;
        }
        self.reject(
            "JSX outside the component's returned template is not supported.".to_owned(),
            element.span,
        );
    }

    fn visit_jsx_fragment(&mut self, fragment: &oxc_ast::ast::JSXFragment<'a>) {
        if self.setup_calls.is_some() {
            walk::walk_jsx_fragment(self, fragment);
            return;
        }
        self.reject(
            "JSX outside the component's returned template is not supported.".to_owned(),
            fragment.span,
        );
    }

    // TypeScript-only syntax is erased, so names in it never reach the output.
    fn visit_ts_type(&mut self, _ts_type: &oxc_ast::ast::TSType<'a>) {}

    fn visit_ts_type_parameter_declaration(
        &mut self,
        _declaration: &oxc_ast::ast::TSTypeParameterDeclaration<'a>,
    ) {
    }

    fn visit_ts_class_implements(&mut self, _implements: &oxc_ast::ast::TSClassImplements<'a>) {}

    fn visit_ts_interface_declaration(
        &mut self,
        _declaration: &oxc_ast::ast::TSInterfaceDeclaration<'a>,
    ) {
    }

    fn visit_ts_type_alias_declaration(
        &mut self,
        _declaration: &oxc_ast::ast::TSTypeAliasDeclaration<'a>,
    ) {
    }

    fn visit_export_specifier(&mut self, specifier: &oxc_ast::ast::ExportSpecifier<'a>) {
        if specifier.export_kind != ImportOrExportKind::Type {
            walk::walk_export_specifier(self, specifier);
        }
    }

    fn visit_identifier_reference(&mut self, identifier: &oxc_ast::ast::IdentifierReference<'a>) {
        let name = identifier.name.as_str();
        if self.collecting || self.is_shadowed(name) {
            return;
        }
        if let Some(setup_calls) = &self.setup_calls {
            if self.error.is_none()
                && !setup_calls.contains(&identifier.span)
                && self.core_locals.iter().any(|(imported, local)| {
                    local == name && SETUP_HELPERS.contains(&imported.as_str())
                })
            {
                self.error = Some(unsupported_setup_statement(
                    format!(
                        "`{name}` from @naos-ui/core only works directly in the component body, not in another call, a callback or the template."
                    ),
                    identifier.span,
                ));
            }
            return;
        }
        if name == self.component_name {
            self.reject(
                format!(
                    "Module code can't use `{}`: the compiler turns the component function into the `{}` class.",
                    self.component_name, self.class_name
                ),
                identifier.span,
            );
        } else if self
            .core_locals
            .iter()
            .any(|(imported, local)| local == name && imported != "clx")
        {
            self.reject(
                format!(
                    "`{name}` from @naos-ui/core only works inside the component function, not in module code."
                ),
                identifier.span,
            );
        }
    }
}

/// Whether an exported declaration holds the component's compile options,
/// which the generated module doesn't keep.
pub(crate) fn declares_component_options(
    declaration: &oxc_ast::ast::VariableDeclaration<'_>,
) -> bool {
    declaration
        .declarations
        .iter()
        .any(|declarator| binding_identifier_name(&declarator.id) == Some("options"))
}

fn capture_exported_component_options(
    source: &str,
    erasure: &TypeErasurePlan,
    declaration: &oxc_ast::ast::VariableDeclaration<'_>,
    facts: &mut AstModuleFacts,
) -> CompilerResult<()> {
    for declarator in &declaration.declarations {
        if binding_identifier_name(&declarator.id) != Some("options") {
            // The compiler consumes the whole statement, so a second binding
            // in it would be dropped.
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "Declare component `options` in its own `export const` statement.",
                DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                SourceSpan::from_oxc(declarator.span).to_diagnostic(),
            ));
        }
        let Some(Expression::ObjectExpression(options)) = declarator
            .init
            .as_ref()
            .map(Expression::get_inner_expression)
        else {
            // A non-literal would be consumed as options and dropped.
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "`export const options` is reserved for component options and must be an object literal.",
                DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                SourceSpan::from_oxc(declarator.span).to_diagnostic(),
            ));
        };
        let (component_options, reflect_entry_spans) =
            lower_component_options(source, erasure, &mut facts.metadata, options)?;
        facts.component_options = component_options;
        facts.reflect_entry_spans = reflect_entry_spans;
    }
    Ok(())
}

fn lower_component_options(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    options: &oxc_ast::ast::ObjectExpression<'_>,
) -> CompilerResult<(ComponentOptions, Vec<(String, DiagnosticSpan)>)> {
    let mut result = ComponentOptions::default();
    let mut reflect_entry_spans = Vec::new();
    for property in &options.properties {
        let property = match property {
            ObjectPropertyKind::ObjectProperty(property) => property,
            ObjectPropertyKind::MethodProperty(method) => {
                let Some(key) = property_key_name(&method.key) else {
                    continue;
                };
                match key {
                    "shadow" => {
                        return Err(unsupported_with_code(
                            DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                            "Component options only support `styles`, `define`, `delegatesFocus`, and `reflect`.",
                            DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                        ));
                    }
                    "define" | "delegatesFocus" => {
                        return Err(unsupported_with_code(
                            DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                            format!("Component option `{key}` requires a boolean literal."),
                            DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                        ));
                    }
                    "reflect" => {
                        return Err(unsupported_with_code_and_span(
                            DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                            "Component option `reflect` requires a boolean literal or an array of string literals.",
                            DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                            SourceSpan::from_oxc(method.span).to_diagnostic(),
                        ));
                    }
                    "styles" => {
                        return Err(unsupported_with_code_and_span(
                            DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                            "Component option `styles` requires an array literal.",
                            DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                            SourceSpan::from_oxc(method.span).to_diagnostic(),
                        ));
                    }
                    _ => continue,
                }
            }
            ObjectPropertyKind::SpreadProperty(_) => continue,
        };
        let Some(key) = property_key_name(&property.key) else {
            continue;
        };
        if key == "shadow" {
            return Err(unsupported_with_code(
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "Component options only support `styles`, `define`, `delegatesFocus`, and `reflect`.",
                DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
            ));
        }
        if matches!(key, "define" | "delegatesFocus") {
            let Expression::BooleanLiteral(value) = property.value.get_inner_expression() else {
                return Err(unsupported_with_code(
                    DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                    format!("Component option `{key}` requires a boolean literal."),
                    DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                ));
            };
            if key == "define" {
                result.define = value.value;
            } else {
                result.delegates_focus = value.value;
            }
            continue;
        }
        if key == "reflect" {
            reflect_entry_spans.clear();
            match property.value.get_inner_expression() {
                Expression::BooleanLiteral(value) => {
                    result.reflect = if value.value {
                        PropReflection::All
                    } else {
                        PropReflection::None
                    };
                }
                Expression::ArrayExpression(values) => {
                    let mut names = Vec::with_capacity(values.elements.len());
                    for element in &values.elements {
                        let Some(Expression::StringLiteral(literal)) = element
                            .as_expression()
                            .map(Expression::get_inner_expression)
                        else {
                            return Err(unsupported_with_code_and_span(
                                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                                "Component option `reflect` array entries must be string literals.",
                                DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                                SourceSpan::from_oxc(element.span()).to_diagnostic(),
                            ));
                        };
                        let Some(name) = literal.value.as_str() else {
                            return Err(unsupported_with_code_and_span(
                                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                                "Component option `reflect` array entries must be valid UTF-8 string literals.",
                                DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                                SourceSpan::from_oxc(literal.span).to_diagnostic(),
                            ));
                        };
                        let name = name.to_owned();
                        reflect_entry_spans.push((
                            name.clone(),
                            SourceSpan::from_oxc(literal.span).to_diagnostic(),
                        ));
                        names.push(name);
                    }
                    result.reflect = PropReflection::Props(names);
                }
                _ => {
                    return Err(unsupported_with_code_and_span(
                        DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                        "Component option `reflect` requires a boolean literal or an array of string literals.",
                        DIAGNOSTIC_HINT_COMPONENT_OPTIONS,
                        SourceSpan::from_oxc(property.value.span()).to_diagnostic(),
                    ));
                }
            }
            continue;
        }
        if key != "styles" {
            continue;
        }
        let Expression::ArrayExpression(values) = &property.value else {
            continue;
        };
        for value in &values.elements {
            let text = erased_source_span(source, erasure, SourceSpan::from_oxc(value.span()))?
                .trim()
                .to_owned();
            if let Some(expr) = value.as_expression() {
                metadata.record_static_expr(&text, expr);
            }
            result.styles.push(text);
        }
    }
    Ok((result, reflect_entry_spans))
}

fn property_key_name<'a>(key: &'a PropertyKey<'a>) -> Option<&'a str> {
    match key {
        PropertyKey::StaticIdentifier(identifier) => Some(identifier.name.as_str()),
        PropertyKey::StaticStringLiteral(value) | PropertyKey::StringLiteral(value) => {
            value.value.as_str()
        }
        _ => None,
    }
}

/// Whether the generated module drops imports from `source` or writes its own.
pub(crate) fn is_replaced_import(source: &str) -> bool {
    source == "@naos-ui/core" || source.contains(".wc") || is_inline_css_source(source)
}

fn capture_runtime_import(
    source: &str,
    erasure: &TypeErasurePlan,
    import: &oxc_ast::ast::ImportDeclaration<'_>,
    facts: &mut AstModuleFacts,
) -> CompilerResult<()> {
    if import.import_kind == ImportOrExportKind::Type
        || import.source.value.as_str().is_some_and(is_replaced_import)
    {
        return Ok(());
    }
    if import
        .specifiers
        .as_ref()
        .is_some_and(|specifiers| specifiers.iter().all(is_type_import_specifier))
    {
        return Ok(());
    }
    let span = SourceSpan::from_oxc(import.span());
    if erasure.is_blanked_statement(span.start, span.end) {
        return Ok(());
    }
    facts.runtime_imports.push(RuntimeImport {
        source: erased_source_span(source, erasure, span)?.into_owned(),
    });
    Ok(())
}

fn capture_core_helper_imports(
    import: &oxc_ast::ast::ImportDeclaration<'_>,
    facts: &mut AstModuleFacts,
) {
    if import.source.value.as_str() != Some("@naos-ui/core")
        || import.import_kind == ImportOrExportKind::Type
    {
        return;
    }
    let Some(specifiers) = &import.specifiers else {
        return;
    };
    for specifier in specifiers {
        let specifier = match specifier {
            ImportDeclarationSpecifier::ImportSpecifier(specifier) => specifier,
            ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) => {
                let local = specifier.local.name.as_str().to_owned();
                facts.core_locals.push(("default".to_owned(), local));
                continue;
            }
            ImportDeclarationSpecifier::ImportNamespaceSpecifier(specifier) => {
                let local = specifier.local.name.as_str().to_owned();
                facts.core_locals.push(("*".to_owned(), local));
                continue;
            }
        };
        if specifier.import_kind == ImportOrExportKind::Type {
            continue;
        }
        let Some(imported) = module_export_name(&specifier.imported) else {
            continue;
        };
        let local = specifier.local.name.as_str().to_owned();
        if imported == "clx" {
            facts.clx_local = Some(local.clone());
        }
        facts.core_locals.push((imported, local));
    }
}

pub(crate) fn is_type_import_specifier(specifier: &ImportDeclarationSpecifier<'_>) -> bool {
    matches!(
        specifier,
        ImportDeclarationSpecifier::ImportSpecifier(specifier)
            if specifier.import_kind == ImportOrExportKind::Type
    )
}

fn capture_component_imports(
    import: &oxc_ast::ast::ImportDeclaration<'_>,
    facts: &mut AstModuleFacts,
) {
    let Some(source) = import.source.value.as_str() else {
        return;
    };
    if !source.contains(".wc") {
        return;
    }

    let Some(specifiers) = &import.specifiers else {
        return;
    };

    for specifier in specifiers {
        match specifier {
            ImportDeclarationSpecifier::ImportSpecifier(specifier) => {
                if specifier.import_kind == ImportOrExportKind::Type {
                    continue;
                }
                let Some(imported_name) = module_export_name(&specifier.imported) else {
                    continue;
                };
                facts.component_imports.push(ComponentImport {
                    imported_name,
                    local_name: specifier.local.name.as_str().to_owned(),
                    source: source.to_owned(),
                });
            }
            ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) => {
                let local_name = specifier.local.name.as_str().to_owned();
                facts.component_imports.push(ComponentImport {
                    imported_name: local_name.clone(),
                    local_name,
                    source: source.to_owned(),
                });
            }
            ImportDeclarationSpecifier::ImportNamespaceSpecifier(_) => {}
        }
    }
}

fn capture_style_imports(import: &oxc_ast::ast::ImportDeclaration<'_>, facts: &mut AstModuleFacts) {
    let Some(source) = import.source.value.as_str() else {
        return;
    };
    if !is_inline_css_source(source) {
        return;
    }

    let Some(specifiers) = &import.specifiers else {
        return;
    };

    for specifier in specifiers {
        if let ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) = specifier {
            facts.style_imports.push(StyleImport {
                local_name: specifier.local.name.as_str().to_owned(),
                source: source.to_owned(),
            });
        }
    }
}

fn is_inline_css_source(source: &str) -> bool {
    let Some((path, query)) = source.split_once('?') else {
        return false;
    };
    path.ends_with(".css") && query.split('&').any(|part| part == "inline")
}

fn module_export_name(name: &ModuleExportName<'_>) -> Option<String> {
    match name {
        ModuleExportName::IdentifierName(identifier) => Some(identifier.name.as_str().to_owned()),
        ModuleExportName::IdentifierReference(identifier) => {
            Some(identifier.name.as_str().to_owned())
        }
        ModuleExportName::StringLiteral(_) => None,
    }
}

fn push_function_component(
    source: &str,
    program: &Program<'_>,
    erasure: &TypeErasurePlan,
    function: &Function<'_>,
    facts: &mut AstModuleFacts,
) -> CompilerResult<()> {
    let Some(identifier) = &function.id else {
        return Ok(());
    };
    let name = identifier.name.as_str();
    if !is_pascal_case_identifier(name) {
        return Ok(());
    }
    let Some(body) = &function.body else {
        return Ok(());
    };
    // Check before analyzing the second component so its own diagnostics do
    // not hide the real problem.
    if !facts.function_components.is_empty() {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            format!(
                "A .wc.tsx module compiles one exported component, so `{name}` would be dropped. Move it into its own module."
            ),
            DIAGNOSTIC_HINT_FUNCTION_COMPONENT,
            SourceSpan::from_oxc(identifier.span).to_diagnostic(),
        ));
    }

    facts.metadata.static_bindings = StaticBindings::collect(program, function);
    let semantics = analyze_component_body(source, erasure, &mut facts.metadata, body)?;
    let props = lower_function_props(
        source,
        program,
        &function.params,
        erasure,
        &mut facts.metadata,
    )?;
    facts.function_components.push(AstFunctionComponent {
        name: name.to_owned(),
        name_span: SourceSpan::from_oxc(identifier.span).to_diagnostic(),
        semantics,
        props,
    });
    Ok(())
}

fn analyze_component_body(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    body: &FunctionBody<'_>,
) -> CompilerResult<AstComponentSemantics> {
    let mut semantics = AstComponentSemantics {
        uses_host_helpers: contains_direct_call_in_body(body, "host"),
        ..AstComponentSemantics::default()
    };

    let mut ref_variables = Vec::new();
    for statement in &body.statements {
        capture_body_statement(
            source,
            erasure,
            metadata,
            statement,
            &mut semantics,
            &mut ref_variables,
        )?;
    }
    let mut refs = RefIdentifierVisitor::default();
    refs.visit_function_body(body);
    if let Some((name, span)) = ref_variables.iter().find(|(name, _)| {
        !refs.names.contains(name) && !refs.list_refs.iter().any(|(list, _)| list == name)
    }) {
        return Err(unsupported_setup_statement(
            format!(
                "`let {name}` is not preserved by the compiler. A setup `let` is only supported as a ref, `ref={{{name}}}` on an element or `virtual={{{{ ref: {name} }}}}` on a `<For>`."
            ),
            *span,
        ));
    }
    for (index, (name, span)) in refs.list_refs.iter().enumerate() {
        if !ref_variables.iter().any(|(variable, _)| variable == name) {
            return Err(unsupported_list_at(
                format!(
                    "<For> `virtual.ref` needs a setup variable. Declare it with `let {name} = null as VirtualListHandle | null` or pass an inline arrow function."
                ),
                SourceSpan::from_oxc(*span).to_diagnostic(),
            ));
        }
        // Every list and element keeps its ref for the lifetime of the
        // component, so a second one would silently replace the first.
        if refs.names.contains(name) || refs.list_refs[..index].iter().any(|(list, _)| list == name)
        {
            return Err(unsupported_list_at(
                format!(
                    "`{name}` is already used by another `ref`. Each virtual list needs its own variable."
                ),
                SourceSpan::from_oxc(*span).to_diagnostic(),
            ));
        }
    }

    Ok(semantics)
}

/// Collects `name` from every `ref={name}` JSX attribute and from the
/// `virtual={{ ref: name }}` option of every `<For>`.
#[derive(Default)]
struct RefIdentifierVisitor {
    names: Vec<String>,
    list_refs: Vec<(String, Span)>,
}

impl<'a> Visit<'a> for RefIdentifierVisitor {
    fn visit_jsx_opening_element(&mut self, element: &oxc_ast::ast::JSXOpeningElement<'a>) {
        let is_list = element
            .name
            .get_identifier_name()
            .is_some_and(|name| name == "For");
        for item in &element.attributes {
            if let JSXAttributeItem::Attribute(attribute) = item
                && let oxc_ast::ast::JSXAttributeName::Identifier(name) = &attribute.name
                && let Some(JSXAttributeValue::ExpressionContainer(container)) = &attribute.value
                && let Some(expression) = container.expression.as_expression()
            {
                match (name.name.as_str(), expression) {
                    ("ref", Expression::Identifier(identifier)) => {
                        self.names.push(identifier.name.as_str().to_owned());
                    }
                    // Any other element may have a property of that name.
                    ("virtual", expression) if is_list => self.collect_list_ref(expression),
                    _ => {}
                }
            }
        }
        walk::walk_jsx_opening_element(self, element);
    }
}

impl RefIdentifierVisitor {
    fn collect_list_ref(&mut self, options: &Expression<'_>) {
        let Expression::ObjectExpression(object) = options.get_inner_expression() else {
            return;
        };
        for property in &object.properties {
            if let ObjectPropertyKind::ObjectProperty(property) = property
                && property
                    .key
                    .static_name()
                    .is_some_and(|key| key.as_str() == Some("ref"))
                && let Expression::Identifier(identifier) = property.value.get_inner_expression()
                && identifier.name != "undefined"
            {
                self.list_refs
                    .push((identifier.name.as_str().to_owned(), identifier.span));
            }
        }
    }
}

/// `let el = null`, `let el: T | null = null`, `let el = null as T | null`,
/// `let el = undefined`, and `let el` declare an element ref variable for
/// `ref={el}`.
fn is_element_ref_initializer(init: Option<&Expression<'_>>) -> bool {
    match init.map(Expression::get_inner_expression) {
        None | Some(Expression::NullLiteral(_)) => true,
        Some(Expression::Identifier(identifier)) => identifier.name == "undefined",
        Some(_) => false,
    }
}

fn capture_body_statement(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    statement: &Statement<'_>,
    semantics: &mut AstComponentSemantics,
    ref_variables: &mut Vec<(String, Span)>,
) -> CompilerResult<()> {
    match statement {
        Statement::VariableDeclaration(declaration)
            if declaration.kind == VariableDeclarationKind::Let =>
        {
            for declarator in &declaration.declarations {
                match binding_identifier_name(&declarator.id) {
                    Some(name) if is_element_ref_initializer(declarator.init.as_ref()) => {
                        ref_variables.push((name.to_owned(), declarator.span));
                    }
                    _ => {
                        return Err(unsupported_setup_statement(
                            "`let` declarations in component setup are not preserved by the compiler. A setup `let` is only supported as a ref, `let el = null as HTMLElement | null` with `ref={el}`.",
                            declarator.span,
                        ));
                    }
                }
            }
        }
        Statement::VariableDeclaration(declaration) => {
            if declaration.kind != VariableDeclarationKind::Const {
                return Err(unsupported_setup_statement(
                    format!(
                        "`{}` declarations in component setup are not preserved by the compiler.",
                        declaration.kind.as_str()
                    ),
                    declaration.span,
                ));
            }
            for declarator in &declaration.declarations {
                let Some(local_name) = binding_identifier_name(&declarator.id) else {
                    if let Some(Expression::CallExpression(call)) = &declarator.init
                        && let Some(hook) = call_name(call).filter(|name| is_react_hook_name(name))
                    {
                        return Err(react_hook_error(hook, call.span));
                    }
                    return Err(unsupported_setup_statement(
                        "Destructuring declarations in component setup are not preserved by the compiler.",
                        declarator.span,
                    ));
                };
                match &declarator.init {
                    Some(Expression::CallExpression(call)) => {
                        capture_authoring_const(
                            source, erasure, metadata, local_name, call, semantics,
                        )?;
                    }
                    Some(Expression::ArrowFunctionExpression(arrow)) => {
                        let Some(selector) = capture_keyed_selector(local_name, arrow, semantics)
                        else {
                            return Err(unsupported_setup_statement(
                                format!(
                                    "Setup function `{local_name}` is not preserved by the compiler, so the template and handlers cannot call it."
                                ),
                                declarator.span,
                            ));
                        };
                        semantics.keyed_selectors.push(selector);
                    }
                    _ => {
                        return Err(unsupported_setup_statement(
                            format!(
                                "Setup constant `{local_name}` is not preserved by the compiler. Only state(), computed(), event(), formControl(), and keyed selector arrows are kept."
                            ),
                            declarator.span,
                        ));
                    }
                }
            }
        }
        // `void name` marks a binding as intentionally unused; it has no effect.
        Statement::ExpressionStatement(statement) if is_void_identifier(&statement.expression) => {}
        Statement::ExpressionStatement(statement) => {
            let Expression::CallExpression(call) = &statement.expression else {
                return Err(unsupported_setup_statement(
                    "Expression statements in component setup are not preserved by the compiler.",
                    statement.span,
                ));
            };
            match call_name(call) {
                Some("effect") => {
                    let Some(callback) = call.arguments.first() else {
                        return Err(unsupported_with_code_and_span(
                            DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
                            "effect() requires an arrow function callback.",
                            DIAGNOSTIC_HINT_EFFECT_CALLBACK,
                            SourceSpan::from_oxc(call.span).to_diagnostic(),
                        ));
                    };
                    let (callback_source, arrow) =
                        capture_callback_arrow_source(source, erasure, "effect", callback)?;
                    metadata.record_effect_uses(&callback_source, arrow);
                    semantics.effects.push(EffectDefinition {
                        callback: callback_source,
                    });
                }
                Some("inspect") => {
                    let (Some(first), Some(last)) = (call.arguments.first(), call.arguments.last())
                    else {
                        return Err(unsupported(
                            "inspect() requires at least one value expression.",
                        ));
                    };
                    let span = SourceSpan {
                        start: first.span().start as usize,
                        end: last.span().end as usize,
                    };
                    let arguments = erased_source_span(source, erasure, span)?.into_owned();
                    metadata.record_arguments_uses(&arguments, &call.arguments);
                    semantics.inspects.push(InspectDefinition { arguments });
                }
                Some("onConnected") => {
                    let Some(callback) = call.arguments.first() else {
                        return Err(unsupported("onConnected() requires a callback."));
                    };
                    let (callback_source, _) =
                        capture_callback_arrow_source(source, erasure, "onConnected", callback)?;
                    semantics
                        .connected_callbacks
                        .push(LifecycleCallbackDefinition {
                            callback: callback_source,
                        });
                }
                Some("onDisconnected") => {
                    let Some(callback) = call.arguments.first() else {
                        return Err(unsupported("onDisconnected() requires a callback."));
                    };
                    let (callback_source, _) =
                        capture_callback_arrow_source(source, erasure, "onDisconnected", callback)?;
                    semantics
                        .disconnected_callbacks
                        .push(LifecycleCallbackDefinition {
                            callback: callback_source,
                        });
                }
                Some(hook) if is_react_hook_name(hook) => {
                    return Err(react_hook_error(hook, call.span));
                }
                _ => {
                    return Err(unsupported_setup_statement(
                        "Only effect(), inspect(), onConnected(), and onDisconnected() calls are kept as component setup statements.",
                        statement.span,
                    ));
                }
            }
        }
        Statement::ReturnStatement(statement) => {
            if semantics.template.is_some() {
                return Err(unsupported_setup_statement(
                    "Component setup may return only one JSX template.",
                    statement.span,
                ));
            }
            if statement.argument.is_none() {
                return Err(unsupported_setup_statement(
                    "A bare `return` in component setup is not supported; return the JSX template once.",
                    statement.span,
                ));
            }
            if let Some(argument) = &statement.argument {
                if is_returned_jsx_callback(argument) {
                    return Err(unsupported_with_code_and_span(
                        DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER,
                        "Naos components do not support `return () => JSX` factory render functions. Component functions are instance setup declarations with one JSX return.",
                        DIAGNOSTIC_HINT_INSTANCE_SETUP,
                        SourceSpan::from_oxc(argument.span()).to_diagnostic(),
                    ));
                }
                semantics.template =
                    Some(lower_return_template(source, erasure, metadata, argument)?);
            }
        }
        // Type-only declarations are erased and need no runtime scope.
        Statement::TSTypeAliasDeclaration(_)
        | Statement::TSInterfaceDeclaration(_)
        | Statement::EmptyStatement(_) => {}
        Statement::FunctionDeclaration(function) => {
            let name = function
                .id
                .as_ref()
                .map_or("anonymous", |identifier| identifier.name.as_str());
            return Err(unsupported_setup_statement(
                format!(
                    "Setup function `{name}` is not preserved by the compiler, so the template and handlers cannot call it."
                ),
                function.span,
            ));
        }
        Statement::IfStatement(statement) => {
            return Err(unsupported_setup_statement(
                "`if` statements in component setup are not supported; an early `return` would be dropped. Use <Show> or <Switch>/<Match> in the template.",
                statement.span,
            ));
        }
        other => {
            return Err(unsupported_setup_statement(
                "This statement in component setup is not preserved by the compiler.",
                other.span(),
            ));
        }
    }
    Ok(())
}

fn is_void_identifier(expression: &Expression<'_>) -> bool {
    matches!(
        expression,
        Expression::UnaryExpression(unary)
            if unary.operator == oxc_syntax::operator::UnaryOperator::Void
                && matches!(unary.argument.get_inner_expression(), Expression::Identifier(_))
    )
}

fn unsupported_setup_statement(message: impl Into<String>, span: Span) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_SETUP_STATEMENT,
        message,
        DIAGNOSTIC_HINT_SETUP_STATEMENT,
        SourceSpan::from_oxc(span).to_diagnostic(),
    )
}

/// `useState`, `useEffect`, and other `use` + uppercase names follow the React
/// hook naming convention.
fn is_react_hook_name(name: &str) -> bool {
    name.strip_prefix("use")
        .and_then(|rest| rest.chars().next())
        .is_some_and(|first| first.is_ascii_uppercase())
}

fn react_hook_error(hook: &str, span: Span) -> CompilerError {
    unsupported_setup_statement(
        format!(
            "React hooks such as `{hook}()` are not supported in Naos components. Use state(), computed(), or effect() from @naos-ui/core."
        ),
        span,
    )
}

fn lower_return_template(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    expression: &Expression<'_>,
) -> CompilerResult<TemplateElement> {
    match expression {
        Expression::JSXElement(element) => lower_jsx_element(source, erasure, metadata, element),
        Expression::ParenthesizedExpression(parenthesized) => {
            lower_return_template(source, erasure, metadata, &parenthesized.expression)
        }
        Expression::JSXFragment(fragment) => Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            "Function components must return a single root element; a JSX fragment (`<>...</>`) cannot be the component root.",
            DIAGNOSTIC_HINT_SINGLE_ROOT,
            SourceSpan::from_oxc(fragment.span).to_diagnostic(),
        )),
        _ => Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            "Function components must return a TSX element.",
            DIAGNOSTIC_HINT_SINGLE_ROOT,
            SourceSpan::from_oxc(expression.span()).to_diagnostic(),
        )),
    }
}

fn lower_jsx_element(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    element: &JSXElement<'_>,
) -> CompilerResult<TemplateElement> {
    let tag_name = source_span(
        source,
        SourceSpan::from_oxc(element.opening_element.name.span()),
    )?
    .to_owned();
    let attributes = element
        .opening_element
        .attributes
        .iter()
        .map(|attribute| lower_jsx_attribute(source, erasure, metadata, attribute))
        .collect::<CompilerResult<Vec<_>>>()?;
    let element_span = SourceSpan::from_oxc(element.span).to_diagnostic();
    let children = lower_jsx_children(
        source,
        erasure,
        metadata,
        &tag_name,
        &attributes,
        &element.opening_element.attributes,
        &element.children,
        element_span,
    )?;

    let mut element = TemplateElement {
        tag_name,
        span: Some(element_span),
        attributes,
        children,
    };
    add_horizontal_orientation(&mut element);
    Ok(element)
}

/// Adds `aria-orientation="horizontal"` to the listbox, menu or tree around a
/// horizontal virtual list, because these roles are vertical by default. Not
/// next to a spread, which can change the role or remove the attribute later.
fn add_horizontal_orientation(element: &mut TemplateElement) {
    if contains_horizontal_list(&element.children)
        && matches!(
            static_role(element).as_deref(),
            Some("listbox" | "menu" | "tree")
        )
        && !element_has_named_attribute(element, "aria-orientation")
        && !has_spread_attribute(element)
    {
        element.attributes.push(TemplateAttribute::Named {
            name: "aria-orientation".to_owned(),
            value: AttributeValue::Static("horizontal".to_owned()),
        });
    }
}

/// Whether a horizontal virtual list renders its items here, also inside a
/// `<Show>` or `<Switch>`.
fn contains_horizontal_list(children: &[TemplateChild]) -> bool {
    children.iter().any(|child| match child {
        TemplateChild::List(list) => list
            .r#virtual
            .as_ref()
            .is_some_and(|options| options.axis == TemplateListVirtualAxis::Horizontal),
        TemplateChild::Element(element) => {
            matches!(
                element.tag_name.as_str(),
                "For" | "Show" | "Switch" | "Match"
            ) && contains_horizontal_list(&element.children)
        }
        TemplateChild::Expression(_) | TemplateChild::Text(_) => false,
    })
}

#[allow(clippy::too_many_arguments)]
fn lower_jsx_children(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    tag_name: &str,
    attributes: &[TemplateAttribute],
    raw_attributes: &[JSXAttributeItem<'_>],
    children: &[JSXChild<'_>],
    element_span: DiagnosticSpan,
) -> CompilerResult<Vec<TemplateChild>> {
    if matches!(tag_name, "For" | "Index") {
        return lower_list_control(
            source,
            erasure,
            metadata,
            tag_name,
            attributes,
            raw_attributes,
            children,
            element_span,
        )
        .map(|list| vec![TemplateChild::List(list)]);
    }

    children
        .iter()
        .filter_map(|child| lower_jsx_child(source, erasure, metadata, child).transpose())
        .collect()
}

fn lower_jsx_attribute(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    attribute: &JSXAttributeItem<'_>,
) -> CompilerResult<TemplateAttribute> {
    match attribute {
        JSXAttributeItem::SpreadAttribute(spread) => {
            let expression = expression_source(source, erasure, &spread.argument)?;
            metadata.record_identifier_uses(&expression, &spread.argument);
            Ok(TemplateAttribute::Spread { expression })
        }
        JSXAttributeItem::Attribute(attribute) => {
            let name = source_span(source, SourceSpan::from_oxc(attribute.name.span()))?.to_owned();
            let value = if event_name_from_attribute(&name).is_some() {
                lower_event_attribute_value(
                    source,
                    erasure,
                    metadata,
                    &name,
                    attribute.value.as_ref(),
                    SourceSpan::from_oxc(attribute.span).to_diagnostic(),
                )?
            } else if name == "role"
                && let Some(JSXAttributeValue::ExpressionContainer(container)) = &attribute.value
                && let Some(Expression::StringLiteral(role)) = container
                    .expression
                    .as_expression()
                    .map(Expression::get_inner_expression)
                && let Some(role) = role.value.as_str()
            {
                // The compiler reads static roles, so `role={"list"}` has to
                // be as static as `role="list"`.
                AttributeValue::Static(role.to_owned())
            } else {
                match &attribute.value {
                    None => AttributeValue::Boolean,
                    Some(JSXAttributeValue::StringLiteral(value)) => {
                        let raw = value.value.as_str().map_or_else(
                            || Cow::Owned(value.value.display().to_string()),
                            Cow::Borrowed,
                        );
                        AttributeValue::Static(decode_jsx_entities(&raw))
                    }
                    Some(JSXAttributeValue::ExpressionContainer(container)) => {
                        if let JSXExpression::JSXElement(element) = &container.expression {
                            AttributeValue::Element(lower_jsx_element(
                                source, erasure, metadata, element,
                            )?)
                        } else {
                            let Some(expression) =
                                lower_jsx_expression(source, erasure, &container.expression)?
                            else {
                                return Err(unsupported(
                                    "JSX attribute expressions must not be empty.",
                                ));
                            };
                            if let Some(expr) = container.expression.as_expression() {
                                metadata.record_identifier_uses(&expression, expr);
                                metadata.record_static_expr(&expression, expr);
                                if name == "style" {
                                    metadata.record_style_entries(
                                        &expression,
                                        source,
                                        erasure,
                                        expr,
                                    );
                                }
                            }
                            AttributeValue::Expression(expression)
                        }
                    }
                    Some(JSXAttributeValue::Element(element)) => AttributeValue::Element(
                        lower_jsx_element(source, erasure, metadata, element)?,
                    ),
                    Some(JSXAttributeValue::Fragment(_)) => {
                        return Err(unsupported(
                            "JSX fragments are not supported as attribute values in this milestone.",
                        ));
                    }
                }
            };
            Ok(TemplateAttribute::Named { name, value })
        }
    }
}

fn lower_event_attribute_value(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    name: &str,
    value: Option<&JSXAttributeValue<'_>>,
    span: DiagnosticSpan,
) -> CompilerResult<AttributeValue> {
    let Some(JSXAttributeValue::ExpressionContainer(container)) = value else {
        return Err(unsupported_event_handler(
            format!("Event attribute `{name}` must use a braced handler expression."),
            span,
        ));
    };
    let JSXExpression::CallExpression(call) = &container.expression else {
        let Some(handler_expression) =
            lower_jsx_expression(source, erasure, &container.expression)?
        else {
            return Err(unsupported_event_handler(
                format!("Event attribute `{name}` must not be empty."),
                span,
            ));
        };
        if let Some(expr) = container.expression.as_expression() {
            metadata.record_handler_meta(&handler_expression, expr);
            metadata.record_identifier_uses(&handler_expression, expr);
        }
        return Ok(AttributeValue::EventHandler(TemplateEventHandler {
            handler_expression,
            options_expression: None,
        }));
    };
    if call_name(call) != Some("on") {
        let handler_expression = expression_source(source, erasure, &container.expression)?;
        if let Some(expr) = container.expression.as_expression() {
            metadata.record_handler_meta(&handler_expression, expr);
            metadata.record_identifier_uses(&handler_expression, expr);
        }
        return Ok(AttributeValue::EventHandler(TemplateEventHandler {
            handler_expression,
            options_expression: None,
        }));
    }

    if call
        .arguments
        .first()
        .and_then(argument_string_literal)
        .is_some()
    {
        return Err(unsupported_event_handler(
            "`on(eventName, handler)` is no longer supported. The JSX attribute supplies the event name.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    if !(1..=2).contains(&call.arguments.len()) {
        return Err(unsupported_event_handler(
            "`on()` requires a handler and accepts one optional listener-options argument.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    if call
        .arguments
        .iter()
        .any(|argument| matches!(argument, Argument::SpreadElement(_)))
    {
        return Err(unsupported_event_handler(
            "`on()` does not accept spread arguments.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }

    let handler_expression = erased_source_span(
        source,
        erasure,
        SourceSpan::from_oxc(call.arguments[0].span()),
    )?
    .into_owned();
    if let Some(expr) = call.arguments[0].as_expression() {
        metadata.record_handler_meta(&handler_expression, expr);
        metadata.record_identifier_uses(&handler_expression, expr);
    }
    let options_expression = call
        .arguments
        .get(1)
        .map(|argument| {
            let text = erased_source_span(source, erasure, SourceSpan::from_oxc(argument.span()))?
                .into_owned();
            if let Some(expr) = argument.as_expression() {
                metadata.record_identifier_uses(&text, expr);
            }
            Ok(text)
        })
        .transpose()?;
    Ok(AttributeValue::EventHandler(TemplateEventHandler {
        handler_expression,
        options_expression,
    }))
}

fn unsupported_event_handler(message: impl Into<String>, span: DiagnosticSpan) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER,
        message,
        DIAGNOSTIC_HINT_EVENT_HANDLER,
        span,
    )
}

fn lower_jsx_child(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    child: &JSXChild<'_>,
) -> CompilerResult<Option<TemplateChild>> {
    match child {
        JSXChild::Text(text) => {
            let cleaned = clean_jsx_text(text.value.as_str());
            Ok((!cleaned.is_empty()).then(|| TemplateChild::Text(decode_jsx_entities(&cleaned))))
        }
        JSXChild::Element(element) => lower_jsx_element(source, erasure, metadata, element)
            .map(TemplateChild::Element)
            .map(Some),
        JSXChild::ExpressionContainer(container) => {
            lower_jsx_expression_child(source, erasure, metadata, &container.expression)
        }
        JSXChild::Fragment(fragment) => Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            "JSX fragments are not supported as children.",
            "Move the fragment's children into the parent element, or wrap them in an element.",
            SourceSpan::from_oxc(fragment.span).to_diagnostic(),
        )),
        JSXChild::Spread(spread) => Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
            "JSX spread children (`{...items}`) are not supported.",
            "Render collections with a keyed `.map()` or a <For> list.",
            SourceSpan::from_oxc(spread.span).to_diagnostic(),
        )),
    }
}

fn lower_jsx_expression_child(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    expression: &JSXExpression<'_>,
) -> CompilerResult<Option<TemplateChild>> {
    if matches!(expression, JSXExpression::EmptyExpression(_)) {
        return Ok(None);
    }
    if let JSXExpression::CallExpression(call) = expression
        && let Some(list) = lower_map_list(source, erasure, metadata, call)?
    {
        return Ok(Some(TemplateChild::List(list)));
    }
    // Reject JSX inside the expression directly on the live OXC AST, where its
    // own span is known and without re-parsing the expression string.
    validate_child_expression_ast(
        expression,
        Some(SourceSpan::from_oxc(expression.span()).to_diagnostic()),
    )?;
    let expression_text = jsx_expression_source(source, erasure, expression)?;
    metadata.record_validated_child(&expression_text);
    if let Some(expr) = expression.as_expression() {
        metadata.record_identifier_uses(&expression_text, expr);
        metadata.record_static_expr(&expression_text, expr);
    }
    Ok(Some(TemplateChild::Expression(expression_text)))
}

fn lower_map_list(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    call: &CallExpression<'_>,
) -> CompilerResult<Option<TemplateList>> {
    let Expression::StaticMemberExpression(member) = call.callee.get_inner_expression() else {
        return Ok(None);
    };
    if member.property.name.as_str() != "map" {
        return Ok(None);
    }
    if call.arguments.len() != 1 {
        return Err(unsupported_list(
            "Naos .map() list expressions support exactly one callback argument.",
        ));
    }
    let Argument::ArrowFunctionExpression(callback) = &call.arguments[0] else {
        return Err(unsupported_list(
            ".map() callback must be an arrow function.",
        ));
    };
    let each_expression = expression_source(source, erasure, &member.object)?;
    if each_expression.is_empty() {
        return Err(unsupported_list(
            "Naos .map() list expressions must have an array expression before .map().",
        ));
    }
    metadata.record_identifier_uses(&each_expression, &member.object);
    lower_list_callback(
        source,
        erasure,
        metadata,
        callback,
        each_expression,
        ListControlKind::ItemKeyed,
        None,
        None,
        None,
        ".map() callback",
        SourceSpan::from_oxc(call.span).to_diagnostic(),
    )
    .map(Some)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ListControlKind {
    ItemKeyed,
    IndexKeyed,
}

#[allow(clippy::too_many_arguments)]
fn lower_list_control(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    tag_name: &str,
    attributes: &[TemplateAttribute],
    raw_attributes: &[JSXAttributeItem<'_>],
    children: &[JSXChild<'_>],
    element_span: DiagnosticSpan,
) -> CompilerResult<TemplateList> {
    let label = if tag_name == "For" {
        "<For>"
    } else {
        "<Index>"
    };
    let allowed = if tag_name == "For" {
        &["each", "motion", "virtual", "keepAlive"][..]
    } else {
        &["each"][..]
    };
    reject_list_control_attributes(attributes, allowed, label)?;
    let each_expression = required_list_expression_attribute(attributes, "each", label)?;
    let motion = if tag_name == "For" {
        lower_list_motion(attributes)?
    } else {
        None
    };
    let virtual_config = if tag_name == "For" {
        lower_list_virtual(source, erasure, metadata, raw_attributes, element_span)?
    } else {
        None
    };
    let keep_alive = if tag_name == "For" {
        lower_list_keep_alive(raw_attributes)?
    } else {
        None
    };
    if motion.is_some() && virtual_config.is_some() {
        return Err(unsupported_list_at(
            "<For> does not yet support combining `virtual` with `motion=\"flip\"`.",
            element_span,
        ));
    }
    if keep_alive.is_some() && virtual_config.is_some() {
        return Err(unsupported_list_at(
            "<For> cannot combine `keepAlive` with `virtual`.",
            element_span,
        ));
    }
    let mut callback_expression = None;
    for child in children {
        match child {
            JSXChild::Text(text) if text.value.trim().is_empty() => {}
            JSXChild::ExpressionContainer(container)
                if matches!(container.expression, JSXExpression::EmptyExpression(_)) => {}
            JSXChild::ExpressionContainer(container) if callback_expression.is_none() => {
                callback_expression = Some(&container.expression);
            }
            _ => {
                return Err(unsupported_list_at(
                    format!("{label} requires exactly one braced arrow-function child."),
                    element_span,
                ));
            }
        }
    }
    let Some(JSXExpression::ArrowFunctionExpression(callback)) = callback_expression else {
        return Err(unsupported_list_at(
            format!("{label} requires exactly one braced arrow-function child."),
            element_span,
        ));
    };
    let kind = if tag_name == "For" {
        ListControlKind::ItemKeyed
    } else {
        ListControlKind::IndexKeyed
    };
    lower_list_callback(
        source,
        erasure,
        metadata,
        callback,
        each_expression,
        kind,
        motion,
        virtual_config,
        keep_alive,
        &format!("{label} child"),
        element_span,
    )
}

#[allow(clippy::too_many_arguments)]
fn lower_list_callback(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    callback: &ArrowFunctionExpression<'_>,
    each_expression: String,
    kind: ListControlKind,
    motion: Option<TemplateListMotion>,
    virtual_config: Option<TemplateListVirtual>,
    keep_alive: Option<u32>,
    label: &str,
    list_span: DiagnosticSpan,
) -> CompilerResult<TemplateList> {
    let callback_span = SourceSpan::from_oxc(callback.span).to_diagnostic();
    let Some(body_expression) = callback.get_expression() else {
        return Err(unsupported_list_at(
            format!("{label} must use an expression body that returns JSX."),
            callback_span,
        ));
    };
    if callback.params.rest.is_some() || !(1..=2).contains(&callback.params.items.len()) {
        return Err(unsupported_list_at(
            format!("{label} currently supports item and index parameters only."),
            callback_span,
        ));
    }
    let Some(item_name) = binding_identifier_name(&callback.params.items[0].pattern) else {
        return Err(unsupported_list_at(
            format!("{label} parameters must be simple identifiers."),
            callback_span,
        ));
    };
    let index_name = match callback.params.items.get(1) {
        Some(parameter) => binding_identifier_name(&parameter.pattern).ok_or_else(|| {
            unsupported_list_at(
                format!("{label} parameters must be simple identifiers."),
                callback_span,
            )
        })?,
        None if item_name == "index" => "__naosUnusedIndex",
        None => "index",
    };
    // Only a non-element body is a list-shape error; errors inside the row
    // element keep their own code, span, and hint.
    let Expression::JSXElement(row) = body_expression.without_parentheses() else {
        return Err(unsupported_list_at(
            format!("{label} must return a JSX element expression."),
            callback_span,
        ));
    };
    let template = lower_jsx_element(source, erasure, metadata, row)?;
    let kind = match kind {
        ListControlKind::ItemKeyed => TemplateListKind::ItemKeyed {
            key: required_list_key(&template)?,
        },
        ListControlKind::IndexKeyed => TemplateListKind::IndexKeyed,
    };
    Ok(TemplateList {
        each_expression,
        span: Some(list_span),
        item_name: item_name.to_owned(),
        index_name: index_name.to_owned(),
        kind,
        motion,
        r#virtual: virtual_config.map(Box::new),
        keep_alive,
        template,
    })
}

fn reject_list_control_attributes(
    attributes: &[TemplateAttribute],
    allowed: &[&str],
    label: &str,
) -> CompilerResult<()> {
    for attribute in attributes {
        let TemplateAttribute::Named { name, .. } = attribute else {
            return Err(unsupported_list(format!(
                "{label} does not support JSX spread attributes."
            )));
        };
        if label == "<For>" && name == "ref" {
            return Err(unsupported_list(
                "<For> has no `ref` attribute. A virtual list takes it as an option: `virtual={{ size: 32, ref: list }}`.",
            ));
        }
        if !allowed.iter().any(|allowed_name| *allowed_name == name) {
            return Err(unsupported_list(format!(
                "{label} supports only `{}`.",
                allowed.join("`, `")
            )));
        }
    }
    Ok(())
}

fn required_list_expression_attribute(
    attributes: &[TemplateAttribute],
    name: &str,
    label: &str,
) -> CompilerResult<String> {
    let Some(value) = attributes.iter().find_map(|attribute| match attribute {
        TemplateAttribute::Named {
            name: attribute_name,
            value,
        } if attribute_name == name => Some(value),
        _ => None,
    }) else {
        return Err(unsupported_list(format!(
            "{label} requires the `{name}` attribute."
        )));
    };
    match value {
        AttributeValue::Expression(expression) if !expression.trim().is_empty() => {
            Ok(expression.trim().to_owned())
        }
        _ => Err(unsupported_list(format!(
            "{label} `{name}` must use a non-empty braced expression."
        ))),
    }
}

const DEFAULT_KEEP_ALIVE_LIMIT: u32 = 1000;

fn lower_list_keep_alive(raw_attributes: &[JSXAttributeItem<'_>]) -> CompilerResult<Option<u32>> {
    let Some(attribute) = raw_attributes.iter().find_map(|item| match item {
        JSXAttributeItem::Attribute(attribute) => match &attribute.name {
            oxc_ast::ast::JSXAttributeName::Identifier(name) if name.name == "keepAlive" => {
                Some(attribute)
            }
            _ => None,
        },
        JSXAttributeItem::SpreadAttribute(_) => None,
    }) else {
        return Ok(None);
    };
    let attr_span = SourceSpan::from_oxc(attribute.span).to_diagnostic();
    let Some(value) = &attribute.value else {
        return Ok(Some(DEFAULT_KEEP_ALIVE_LIMIT));
    };
    let JSXAttributeValue::ExpressionContainer(container) = value else {
        return Err(unsupported_list_at(
            "<For> `keepAlive` must be a boolean literal or a positive integer literal.",
            attr_span,
        ));
    };
    let Some(expression) = container.expression.as_expression() else {
        return Err(unsupported_list_at(
            "<For> `keepAlive` must be a boolean literal or a positive integer literal.",
            attr_span,
        ));
    };
    match expression.get_inner_expression() {
        Expression::BooleanLiteral(literal) => {
            Ok(literal.value.then_some(DEFAULT_KEEP_ALIVE_LIMIT))
        }
        Expression::NumericLiteral(literal)
            if literal.value.is_finite()
                && literal.value >= 1.0
                && literal.value.fract() == 0.0
                && literal.value <= f64::from(u32::MAX) =>
        {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            Ok(Some(literal.value as u32))
        }
        _ => Err(unsupported_list_at(
            "<For> `keepAlive` must be a boolean literal or a positive integer literal.",
            attr_span,
        )),
    }
}

fn lower_list_motion(
    attributes: &[TemplateAttribute],
) -> CompilerResult<Option<TemplateListMotion>> {
    let Some(value) = attributes.iter().find_map(|attribute| match attribute {
        TemplateAttribute::Named { name, value } if name == "motion" => Some(value),
        _ => None,
    }) else {
        return Ok(None);
    };
    match value {
        AttributeValue::Static(value) if value == "flip" => Ok(Some(TemplateListMotion::Flip)),
        _ => Err(unsupported_list(
            "<For> `motion` currently supports only the static value \"flip\".",
        )),
    }
}

fn lower_list_virtual(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    raw_attributes: &[JSXAttributeItem<'_>],
    element_span: DiagnosticSpan,
) -> CompilerResult<Option<TemplateListVirtual>> {
    let Some(attribute) = raw_attributes.iter().find_map(|item| match item {
        JSXAttributeItem::Attribute(attribute) => match &attribute.name {
            oxc_ast::ast::JSXAttributeName::Identifier(name) if name.name == "virtual" => {
                Some(attribute)
            }
            _ => None,
        },
        JSXAttributeItem::SpreadAttribute(_) => None,
    }) else {
        return Ok(None);
    };
    let inner = match &attribute.value {
        None => {
            return Ok(Some(default_virtual_list()));
        }
        Some(JSXAttributeValue::ExpressionContainer(container)) => {
            let Some(expression) = container.expression.as_expression() else {
                return Err(unsupported_list_at(
                    "<For> `virtual` accepts only a static options object literal so the compiler can choose the layout statically.",
                    element_span,
                ));
            };
            expression.get_inner_expression()
        }
        _ => {
            return Err(unsupported_list_at(
                "<For> `virtual` must be a boolean attribute or a static options object literal such as `virtual={{ size: 32 }}`.",
                element_span,
            ));
        }
    };
    if matches!(inner, Expression::BooleanLiteral(lit) if lit.value) {
        return Ok(Some(default_virtual_list()));
    }
    let Expression::ObjectExpression(object) = inner else {
        return Err(unsupported_list_at(
            "<For> `virtual` accepts only a static options object literal so the compiler can choose the layout statically.",
            element_span,
        ));
    };

    let mut size: Option<TemplateListVirtualNumber> = None;
    let mut estimate: Option<TemplateListVirtualNumber> = None;
    let mut overscan: Option<TemplateListVirtualNumber> = None;
    let mut axis = TemplateListVirtualAxis::Vertical;
    let mut scroller = TemplateListVirtualScroller::Parent;
    let mut anchor = TemplateListVirtualAnchor::Start;
    let mut header_rows: Option<TemplateListVirtualNumber> = None;
    let mut scaled: Option<TemplateListVirtualScaled> = None;
    let mut on_range_change: Option<String> = None;
    let mut list_ref: Option<String> = None;
    let bindings = metadata.static_bindings.clone();
    let number = |option: &str, value: &Expression<'_>| {
        lower_virtual_number(source, erasure, &bindings, option, value)
    };

    for property in &object.properties {
        let property = match property {
            ObjectPropertyKind::ObjectProperty(property) => property,
            ObjectPropertyKind::MethodProperty(_) => {
                return Err(unsupported_list_at(
                    "<For> `virtual` accepts only static option keys and non-method property values.",
                    element_span,
                ));
            }
            ObjectPropertyKind::SpreadProperty(_) => {
                return Err(unsupported_list_at(
                    "<For> `virtual` does not support spread properties in its static options object.",
                    element_span,
                ));
            }
        };
        if property.key.is_computed() {
            return Err(unsupported_list_at(
                "<For> `virtual` accepts only static option keys and non-method property values.",
                element_span,
            ));
        }
        let key_name = match &property.key {
            PropertyKey::StaticIdentifier(identifier) => identifier.name.as_str(),
            PropertyKey::StaticStringLiteral(literal) => {
                let Some(value) = literal.value.as_str() else {
                    return Err(unsupported_list_at(
                        "<For> `virtual` option keys must be static identifiers or string literals.",
                        element_span,
                    ));
                };
                value
            }
            _ => {
                return Err(unsupported_list_at(
                    "<For> `virtual` option keys must be static identifiers or string literals.",
                    element_span,
                ));
            }
        };
        let prop_value = property.value.get_inner_expression();
        match key_name {
            "size" => size = Some(number("size", &property.value)?),
            "estimate" => estimate = Some(number("estimate", &property.value)?),
            "overscan" => overscan = Some(number("overscan", &property.value)?),
            "headerRows" => header_rows = Some(number("headerRows", &property.value)?),
            "axis" => {
                let value_span = SourceSpan::from_oxc(property.value.span()).to_diagnostic();
                let Expression::StringLiteral(literal) = prop_value else {
                    return Err(unsupported_list_at(
                        "<For> `virtual.axis` must be written as a string literal, \"vertical\" or \"horizontal\", because the compiler picks the code for the list by it. Constants, imports and other expressions don't work here.",
                        value_span,
                    ));
                };
                axis = match literal.value.as_str() {
                    Some("vertical") => TemplateListVirtualAxis::Vertical,
                    Some("horizontal") => TemplateListVirtualAxis::Horizontal,
                    _ => {
                        return Err(unsupported_list_at(
                            "<For> `virtual.axis` must be \"vertical\" or \"horizontal\".",
                            value_span,
                        ));
                    }
                };
            }
            "scroller" => {
                let Expression::StringLiteral(literal) = prop_value else {
                    return Err(unsupported_list_at(
                        "<For> `virtual.scroller` must be \"parent\", \"self\", or \"window\".",
                        element_span,
                    ));
                };
                scroller = match literal.value.as_str() {
                    Some("parent") => TemplateListVirtualScroller::Parent,
                    Some("self") => TemplateListVirtualScroller::SelfContainer,
                    Some("window") => TemplateListVirtualScroller::Window,
                    _ => {
                        return Err(unsupported_list_at(
                            "<For> `virtual.scroller` must be \"parent\", \"self\", or \"window\".",
                            element_span,
                        ));
                    }
                };
            }
            "anchor" => {
                let Expression::StringLiteral(literal) = prop_value else {
                    return Err(unsupported_list_at(
                        "<For> `virtual.anchor` must be \"start\" or \"end\".",
                        element_span,
                    ));
                };
                anchor = match literal.value.as_str() {
                    Some("start") => TemplateListVirtualAnchor::Start,
                    Some("end") => TemplateListVirtualAnchor::End,
                    _ => {
                        return Err(unsupported_list_at(
                            "<For> `virtual.anchor` must be \"start\" or \"end\".",
                            element_span,
                        ));
                    }
                };
            }
            "scaled" => match prop_value {
                Expression::BooleanLiteral(literal) => {
                    scaled = if literal.value {
                        Some(TemplateListVirtualScaled::Default)
                    } else {
                        None
                    };
                }
                Expression::ObjectExpression(scaled_obj) => {
                    let mut max_size: Option<TemplateListVirtualNumber> = None;
                    for scaled_prop in &scaled_obj.properties {
                        let scaled_prop = match scaled_prop {
                            ObjectPropertyKind::ObjectProperty(prop) => prop,
                            ObjectPropertyKind::MethodProperty(_) => {
                                return Err(unsupported_list_at(
                                    "<For> `virtual.scaled` accepts only a static `{ maxSize }` object literal.",
                                    element_span,
                                ));
                            }
                            ObjectPropertyKind::SpreadProperty(_) => {
                                return Err(unsupported_list_at(
                                    "<For> `virtual.scaled` does not support spread properties.",
                                    element_span,
                                ));
                            }
                        };
                        if scaled_prop.key.is_computed() {
                            return Err(unsupported_list_at(
                                "<For> `virtual.scaled` accepts only a static `{ maxSize }` object literal.",
                                element_span,
                            ));
                        }
                        let scaled_key = match &scaled_prop.key {
                            PropertyKey::StaticIdentifier(ident) => ident.name.as_str(),
                            PropertyKey::StaticStringLiteral(lit) => {
                                let Some(value) = lit.value.as_str() else {
                                    return Err(unsupported_list_at(
                                        "<For> `virtual.scaled` keys must be static identifiers or string literals.",
                                        element_span,
                                    ));
                                };
                                value
                            }
                            _ => {
                                return Err(unsupported_list_at(
                                    "<For> `virtual.scaled` keys must be static identifiers or string literals.",
                                    element_span,
                                ));
                            }
                        };
                        if scaled_key != "maxSize" {
                            return Err(unsupported_list_at(
                                format!(
                                    "<For> `virtual.scaled` does not support option `{scaled_key}`. Supported option is `maxSize`."
                                ),
                                element_span,
                            ));
                        }
                        max_size = Some(number("scaled.maxSize", &scaled_prop.value)?);
                    }
                    scaled = Some(match max_size {
                        Some(value) => TemplateListVirtualScaled::MaxSize(value),
                        None => TemplateListVirtualScaled::Default,
                    });
                }
                _ => {
                    return Err(unsupported_list_at(
                        "<For> `virtual.scaled` must be a boolean literal or a static `{ maxSize }` object literal.",
                        element_span,
                    ));
                }
            },
            "onRangeChange" => {
                if matches!(
                    prop_value,
                    Expression::NumericLiteral(_)
                        | Expression::StringLiteral(_)
                        | Expression::BooleanLiteral(_)
                        | Expression::NullLiteral(_)
                        | Expression::ObjectExpression(_)
                        | Expression::ArrayExpression(_)
                        | Expression::TemplateLiteral(_)
                ) {
                    return Err(unsupported_list_at(
                        "<For> `virtual.onRangeChange` must be a function expression or callable reference.",
                        element_span,
                    ));
                }
                let handler_source = erased_source_span(
                    source,
                    erasure,
                    SourceSpan::from_oxc(property.value.span()),
                )?
                .trim()
                .to_owned();
                if handler_source.is_empty() {
                    return Err(unsupported_list_at(
                        "<For> `virtual.onRangeChange` must not be empty.",
                        element_span,
                    ));
                }
                metadata.record_identifier_uses(&handler_source, &property.value);
                on_range_change = Some(handler_source);
            }
            "ref" => {
                list_ref = Some(match prop_value {
                    Expression::Identifier(identifier) if identifier.name != "undefined" => {
                        identifier.name.as_str().to_owned()
                    }
                    Expression::ArrowFunctionExpression(_) => {
                        let callback_source = erased_source_span(
                            source,
                            erasure,
                            SourceSpan::from_oxc(property.value.span()),
                        )?
                        .trim()
                        .to_owned();
                        metadata.record_identifier_uses(&callback_source, &property.value);
                        callback_source
                    }
                    _ => {
                        return Err(unsupported_list_at(
                            "<For> `virtual.ref` must be a setup `let` variable or an inline arrow function, such as `let list = null as VirtualListHandle | null` with `virtual={{ size: 32, ref: list }}`.",
                            SourceSpan::from_oxc(property.span).to_diagnostic(),
                        ));
                    }
                });
            }
            other => {
                return Err(unsupported_list_at(
                    format!(
                        "<For> `virtual` does not support option `{other}`. Supported options are `size`, `estimate`, `overscan`, `axis`, `scroller`, `anchor`, `headerRows`, `scaled`, `onRangeChange`, and `ref`."
                    ),
                    element_span,
                ));
            }
        }
    }

    if scaled.is_some() && scroller == TemplateListVirtualScroller::Window {
        return Err(unsupported_list_at(
            "<For> `virtual.scaled` cannot be combined with `scroller: \"window\"`; use `scroller: \"parent\"` or `scroller: \"self\"`.",
            element_span,
        ));
    }

    if axis == TemplateListVirtualAxis::Horizontal {
        if scroller == TemplateListVirtualScroller::Window {
            return Err(unsupported_list_at(
                "<For> `virtual.axis: \"horizontal\"` cannot be combined with `scroller: \"window\"`, because the page doesn't scroll sideways. Use `scroller: \"self\"` with `overflow-x: auto` on the list, or `scroller: \"parent\"` with it on an element around the list.",
                element_span,
            ));
        }
        if header_rows.is_some() {
            return Err(unsupported_list_at(
                "<For> `virtual.headerRows` is for tables and grids, and their rows can't be laid out with `axis: \"horizontal\"`. Remove one of the two options.",
                element_span,
            ));
        }
    }

    let layout = match (size, estimate) {
        (Some(_), Some(_)) => {
            return Err(unsupported_list_at(
                "<For> `virtual` cannot specify both `size` and `estimate`; use `size` for fixed rows or `estimate` for measured rows.",
                element_span,
            ));
        }
        (Some(size), None) => TemplateListVirtualLayout::Fixed(size),
        (None, Some(estimate)) => TemplateListVirtualLayout::Measured(estimate),
        (None, None) => default_virtual_layout(),
    };

    Ok(Some(TemplateListVirtual {
        layout,
        overscan,
        axis,
        scroller,
        anchor,
        header_rows,
        scaled,
        on_range_change,
        r#ref: list_ref,
    }))
}

/// The options of a bare `virtual`.
fn default_virtual_list() -> TemplateListVirtual {
    TemplateListVirtual {
        layout: default_virtual_layout(),
        overscan: None,
        axis: TemplateListVirtualAxis::Vertical,
        scroller: TemplateListVirtualScroller::Parent,
        anchor: TemplateListVirtualAnchor::Start,
        header_rows: None,
        scaled: None,
        on_range_change: None,
        r#ref: None,
    }
}

/// The layout of a bare `virtual`: measured rows with a 32 px estimate.
fn default_virtual_layout() -> TemplateListVirtualLayout {
    TemplateListVirtualLayout::Measured(TemplateListVirtualNumber::Literal("32".to_owned()))
}

/// Lowers a numeric `virtual` option. The compiler checks a value it can
/// compute; the generated module checks the others in development.
fn lower_virtual_number(
    source: &str,
    erasure: &TypeErasurePlan,
    bindings: &StaticBindings,
    option: &str,
    expression: &Expression<'_>,
) -> CompilerResult<TemplateListVirtualNumber> {
    let reject = |message: String, span: Span| {
        unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            message,
            DIAGNOSTIC_HINT_VIRTUAL_NUMBER,
            SourceSpan::from_oxc(span).to_diagnostic(),
        )
    };
    let value = bindings.check_number(expression).map_err(|rejected| {
        reject(
            format!(
                "<For> `virtual.{option}` is read once, when the list is created, so it must be a number, a module-level `const` or an import. {}",
                rejected.reason
            ),
            rejected.span,
        )
    })?;
    let Some(value) = value else {
        return Ok(TemplateListVirtualNumber::Constant(expression_source(
            source, erasure, expression,
        )?));
    };
    // The same rules as `checkVirtualNumbers()` in the runtime.
    let (valid, expected) = if matches!(option, "overscan" | "headerRows") {
        (
            value >= 0.0 && value.fract() == 0.0,
            "a non-negative integer",
        )
    } else {
        (value > 0.0, "a positive number")
    };
    if !valid || !value.is_finite() {
        return Err(reject(
            format!("<For> `virtual.{option}` must be {expected}."),
            expression.span(),
        ));
    }
    // Adding zero turns `-0` into `0`.
    Ok(TemplateListVirtualNumber::Literal(
        (value + 0.0).to_string(),
    ))
}

fn required_list_key(element: &TemplateElement) -> CompilerResult<TemplateListKey> {
    let Some(value) = element
        .attributes
        .iter()
        .find_map(|attribute| match attribute {
            TemplateAttribute::Named { name, value } if name == "key" => Some(value),
            _ => None,
        })
    else {
        return Err(unsupported_with_optional_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "Dynamic .map() lists require a key attribute on the returned root JSX element.",
            DIAGNOSTIC_HINT_LISTS,
            element.span,
        ));
    };
    match value {
        AttributeValue::Expression(expression) if !expression.trim().is_empty() => {
            Ok(TemplateListKey::Expression(expression.trim().to_owned()))
        }
        AttributeValue::Static(value) => Ok(TemplateListKey::Static(value.clone())),
        _ => Err(unsupported_with_optional_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "Dynamic .map() list keys must use a non-empty expression or static value.",
            DIAGNOSTIC_HINT_LISTS,
            element.span,
        )),
    }
}

fn unsupported_list(message: impl Into<String>) -> CompilerError {
    unsupported_with_code(
        DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
        message,
        DIAGNOSTIC_HINT_LISTS,
    )
}

fn unsupported_list_at(message: impl Into<String>, span: DiagnosticSpan) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
        message,
        DIAGNOSTIC_HINT_LISTS,
        span,
    )
}

/// Applies the standard JSX whitespace rules (Babel, TypeScript, React) to
/// raw JSX text (#223): whitespace touching a line break is removed, so text
/// that is only whitespace with a line break disappears, and the remaining
/// lines are joined with one space. Whitespace on the same line as a
/// neighboring tag or expression, such as the space in
/// `<b>{n}</b> {unit}`, is kept. Entities are decoded afterwards, so `&#32;`
/// or `&nbsp;` keep their space.
fn clean_jsx_text(raw: &str) -> String {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let lines = normalized.split('\n').collect::<Vec<_>>();
    let is_space = |character: char| character == ' ' || character == '\t';
    let last_non_empty_line = lines
        .iter()
        .rposition(|line| line.chars().any(|character| !is_space(character)))
        .unwrap_or(0);
    let mut cleaned = String::new();
    for (index, line) in lines.iter().enumerate() {
        let mut line = line.replace('\t', " ");
        if index > 0 {
            line = line.trim_start_matches(' ').to_owned();
        }
        if index + 1 < lines.len() {
            line = line.trim_end_matches(' ').to_owned();
        }
        if line.is_empty() {
            continue;
        }
        cleaned.push_str(&line);
        if index != last_non_empty_line {
            cleaned.push(' ');
        }
    }
    cleaned
}

fn decode_jsx_entities(value: &str) -> String {
    html_escape::decode_html_entities(value).into_owned()
}

fn lower_jsx_expression(
    source: &str,
    erasure: &TypeErasurePlan,
    expression: &JSXExpression<'_>,
) -> CompilerResult<Option<String>> {
    if matches!(expression, JSXExpression::EmptyExpression(_)) {
        return Ok(None);
    }
    jsx_expression_source(source, erasure, expression).map(Some)
}

/// The source of a JSX container's expression. `{a, b}` gets parentheses,
/// because the generated code passes it on as a single argument.
fn jsx_expression_source(
    source: &str,
    erasure: &TypeErasurePlan,
    expression: &JSXExpression<'_>,
) -> CompilerResult<String> {
    let text = expression_source(source, erasure, expression)?;
    Ok(
        if matches!(expression, JSXExpression::SequenceExpression(_)) {
            format!("({text})")
        } else {
            text
        },
    )
}

fn expression_source(
    source: &str,
    erasure: &TypeErasurePlan,
    expression: &impl GetSpan,
) -> CompilerResult<String> {
    let span = trim_raw_span(source, SourceSpan::from_oxc(expression.span()))?;
    Ok(erased_source_span(source, erasure, span)?.into_owned())
}

fn capture_authoring_const(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    local_name: &str,
    call: &CallExpression<'_>,
    semantics: &mut AstComponentSemantics,
) -> CompilerResult<()> {
    reject_removed_call(call)?;
    match call_name(call) {
        Some("state") => {
            let initial_value = match call.arguments.first() {
                Some(initial_value) => {
                    let text = erased_source_span(
                        source,
                        erasure,
                        SourceSpan::from_oxc(initial_value.span()),
                    )?
                    .trim()
                    .to_owned();
                    if let Some(expr) = initial_value.as_expression() {
                        metadata.record_static_expr(&text, expr);
                    }
                    text
                }
                // `state()` starts as `undefined`, like an omitted argument.
                None => "undefined".to_owned(),
            };
            semantics.states.push(StateDefinition {
                local_name: local_name.to_owned(),
                initial_value,
                kind: StateKind::State,
            });
        }
        Some("computed") => {
            let Some(callback) = call.arguments.first() else {
                return Err(unsupported_with_code_and_span(
                    DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
                    "computed() requires an arrow function callback.",
                    DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
                    SourceSpan::from_oxc(call.span).to_diagnostic(),
                ));
            };
            let (expression, expr_node) =
                capture_computed_expression_source(source, erasure, callback)?;
            metadata.record_identifier_uses(&expression, expr_node);
            semantics.computed.push(ComputedDefinition {
                local_name: local_name.to_owned(),
                expression,
            });
        }
        Some("event") => {
            let Some(event_name) = call.arguments.first().and_then(argument_string_literal) else {
                return Err(unsupported_setup_statement(
                    format!("event() for `{local_name}` requires a string literal event name."),
                    call.span,
                ));
            };
            semantics.events.push(EventDefinition {
                local_name: local_name.to_owned(),
                detail_type: call
                    .type_arguments
                    .as_ref()
                    .map(|type_arguments| {
                        source_span(source, SourceSpan::from_oxc(type_arguments.span()))
                            .map(strip_type_argument_delimiters)
                            .map(ToOwned::to_owned)
                    })
                    .transpose()?,
                event_name: event_name.to_owned(),
                options: call
                    .arguments
                    .get(1)
                    .map(|options| capture_event_dispatch_options(local_name, options))
                    .transpose()?
                    .unwrap_or_default(),
            });
        }
        Some("formControl") => {
            let Some(options) = call.arguments.first() else {
                return Err(unsupported("formControl() requires an options object."));
            };
            // An element has one submission value and one `ElementInternals`.
            if !semantics.form_controls.is_empty() {
                return Err(unsupported_setup_statement(
                    format!(
                        "A component can call formControl() only once, so `{local_name}` is not kept."
                    ),
                    call.span,
                ));
            }
            let (form_control, disabled_span) =
                capture_form_control_definition(source, erasure, metadata, local_name, options)?;
            semantics.form_controls.push(form_control);
            semantics.form_disabled_span = disabled_span;
        }
        Some(hook) if is_react_hook_name(hook) => {
            return Err(react_hook_error(hook, call.span));
        }
        _ => {
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                format!(
                    "Component-local factory result `{local_name}` is not preserved by the compiler. Store the result in state() to give it an instance lifetime."
                ),
                DIAGNOSTIC_HINT_FACTORY_RESULT,
                SourceSpan::from_oxc(call.span).to_diagnostic(),
            ));
        }
    }
    Ok(())
}

fn capture_form_control_definition(
    source: &str,
    erasure: &TypeErasurePlan,
    metadata: &mut AstMetadata,
    local_name: &str,
    argument: &Argument<'_>,
) -> CompilerResult<(FormControlDefinition, Option<DiagnosticSpan>)> {
    let Argument::ObjectExpression(options) = argument else {
        return Err(unsupported(
            "formControl() requires a static object literal.",
        ));
    };
    let mut model = None;
    let mut value_expression = None;
    let mut state_expression = None;
    let mut validate_callback = None;
    let mut after_validate_callback = None;
    let mut restore_callback = None;
    let mut reset_callback = None;
    let mut disabled_expression = None;
    let mut disabled_span = None;
    for property in &options.properties {
        let property = match property {
            ObjectPropertyKind::ObjectProperty(property) => property,
            ObjectPropertyKind::MethodProperty(method) => {
                let Some(key) = property_key_name(&method.key) else {
                    return Err(unsupported("formControl() requires static option names."));
                };
                match key {
                    "model" => {
                        return Err(unsupported(
                            "formControl() model must be the literal 'value' or 'checked'.",
                        ));
                    }
                    "disabled" => {
                        return Err(form_disabled_error(
                            SourceSpan::from_oxc(method.span).to_diagnostic(),
                        ));
                    }
                    "value" | "state" | "validate" | "afterValidate" | "restore" | "reset" => {
                        return Err(unsupported(format!(
                            "formControl() option `{key}` requires an arrow function."
                        )));
                    }
                    _ => {
                        return Err(unsupported(format!(
                            "Unknown formControl() option `{key}`."
                        )));
                    }
                }
            }
            ObjectPropertyKind::SpreadProperty(_) => {
                return Err(unsupported(
                    "formControl() does not support spread options.",
                ));
            }
        };
        let Some(key) = property_key_name(&property.key) else {
            return Err(unsupported("formControl() requires static option names."));
        };
        if key == "model" {
            use crate::model::FormValueModel;
            model = match property.value.get_inner_expression() {
                Expression::StringLiteral(literal) => match literal.value.as_str() {
                    Some("value") => Some(FormValueModel::Value),
                    Some("checked") => Some(FormValueModel::Checked),
                    _ => None,
                },
                _ => None,
            };
            if model.is_none() {
                return Err(unsupported(
                    "formControl() model must be the literal 'value' or 'checked'.",
                ));
            }
            continue;
        }
        if key == "disabled" {
            let value = property.value.get_inner_expression();
            let span = SourceSpan::from_oxc(value.span()).to_diagnostic();
            let Expression::Identifier(prop) = value else {
                return Err(form_disabled_error(span));
            };
            metadata.record_identifier_uses(&prop.name, value);
            disabled_expression = Some(prop.name.to_string());
            disabled_span = Some(span);
            continue;
        }
        let Expression::ArrowFunctionExpression(arrow) = property.value.get_inner_expression()
        else {
            return Err(unsupported(format!(
                "formControl() option `{key}` requires an arrow function."
            )));
        };
        let callback = form_callback_source(source, erasure, arrow)?;
        match key {
            "value" | "state" => {
                let expression = if let Some(body_expr) = arrow.get_expression()
                    && arrow.params.items.is_empty()
                    && arrow.params.rest.is_none()
                {
                    let expr = erased_source_span(
                        source,
                        erasure,
                        SourceSpan::from_oxc(body_expr.span()),
                    )?
                    .into_owned();
                    metadata.record_identifier_uses(&expr, body_expr);
                    expr
                } else {
                    let wrapped = format!("({callback})()");
                    metadata.record_identifier_uses(&wrapped, &property.value);
                    wrapped
                };
                if key == "value" {
                    value_expression = Some(expression);
                } else {
                    state_expression = Some(expression);
                }
            }
            "validate" => validate_callback = Some(callback),
            "afterValidate" => after_validate_callback = Some(callback),
            "restore" => restore_callback = Some(callback),
            "reset" => reset_callback = Some(callback),
            _ => {
                return Err(unsupported(format!(
                    "Unknown formControl() option `{key}`."
                )));
            }
        }
    }

    let form_control = FormControlDefinition {
        model,
        local_name: local_name.to_owned(),
        value_expression: value_expression
            .ok_or_else(|| unsupported("formControl() requires a `value` arrow function."))?,
        state_expression,
        validate_callback,
        after_validate_callback,
        restore_callback,
        reset_callback,
        disabled_expression,
    };
    Ok((form_control, disabled_span))
}

/// `disabled` names the prop that a disabled `<fieldset>` turns on, so the
/// compiler cannot apply it to any other expression.
pub(crate) fn form_disabled_error(span: DiagnosticSpan) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
        "formControl() option `disabled` must be a boolean prop identifier.",
        DIAGNOSTIC_HINT_FORM_CONTROL_DISABLED,
        span,
    )
}

fn form_callback_source(
    source: &str,
    erasure: &TypeErasurePlan,
    arrow: &ArrowFunctionExpression<'_>,
) -> CompilerResult<String> {
    if arrow.r#async {
        return Err(unsupported("formControl() callbacks must be synchronous."));
    }
    let mut params = Vec::new();
    for param in &arrow.params.items {
        let pattern =
            erased_source_span(source, erasure, SourceSpan::from_oxc(param.pattern.span()))?;
        let parameter = if let Some(initializer) = &param.initializer {
            format!(
                "{pattern} = {}",
                erased_source_span(source, erasure, SourceSpan::from_oxc(initializer.span()))?
            )
        } else {
            pattern.into_owned()
        };
        params.push(parameter);
    }
    if let Some(rest) = &arrow.params.rest {
        params.push(format!(
            "...{}",
            erased_source_span(
                source,
                erasure,
                SourceSpan::from_oxc(rest.rest.argument.span())
            )?
        ));
    }
    let body = erased_source_span(source, erasure, SourceSpan::from_oxc(arrow.body.span()))?;
    Ok(format!("({}) => {body}", params.join(", ")))
}

fn capture_keyed_selector(
    local_name: &str,
    arrow: &ArrowFunctionExpression<'_>,
    semantics: &AstComponentSemantics,
) -> Option<KeyedSelectorDefinition> {
    let body_expr = arrow.get_expression()?;
    if arrow.params.items.len() != 1 || arrow.params.rest.is_some() {
        return None;
    }
    let parameter_name = binding_identifier_name(&arrow.params.items[0].pattern)?;
    let Expression::BinaryExpression(binary) = body_expr else {
        return None;
    };
    let source_name = keyed_selector_source_name(binary, parameter_name, semantics)?;

    Some(KeyedSelectorDefinition {
        local_name: local_name.to_owned(),
        source_name: source_name.to_owned(),
        parameter_name: parameter_name.to_owned(),
    })
}

fn keyed_selector_source_name<'a>(
    binary: &'a BinaryExpression<'a>,
    parameter_name: &str,
    semantics: &'a AstComponentSemantics,
) -> Option<&'a str> {
    if !matches!(binary.operator.as_str(), "==" | "===") {
        return None;
    }

    if expression_identifier_name(&binary.left) == Some(parameter_name) {
        return state_accessor_call_name(&binary.right, semantics);
    }
    if expression_identifier_name(&binary.right) == Some(parameter_name) {
        return state_accessor_call_name(&binary.left, semantics);
    }
    None
}

fn expression_identifier_name<'a>(expression: &'a Expression<'a>) -> Option<&'a str> {
    match expression {
        Expression::Identifier(identifier) => Some(identifier.name.as_str()),
        Expression::ParenthesizedExpression(expression) => {
            expression_identifier_name(&expression.expression)
        }
        _ => None,
    }
}

fn state_accessor_call_name<'a>(
    expression: &'a Expression<'a>,
    semantics: &'a AstComponentSemantics,
) -> Option<&'a str> {
    match expression {
        Expression::CallExpression(call) if call.arguments.is_empty() => {
            let name = call_name(call)?;
            semantics
                .states
                .iter()
                .any(|state| state.local_name == name)
                .then_some(name)
        }
        Expression::ParenthesizedExpression(expression) => {
            state_accessor_call_name(&expression.expression, semantics)
        }
        _ => None,
    }
}

fn is_returned_jsx_callback(expression: &Expression<'_>) -> bool {
    match expression {
        Expression::ArrowFunctionExpression(arrow) => arrow_function_returns_jsx(arrow),
        Expression::ParenthesizedExpression(expression) => {
            is_returned_jsx_callback(&expression.expression)
        }
        _ => false,
    }
}

fn arrow_function_returns_jsx(arrow: &ArrowFunctionExpression<'_>) -> bool {
    if let Some(expression) = arrow.get_expression() {
        return expression_is_jsx(expression);
    }
    arrow.get_function_body().is_some_and(|body| {
        body.statements.iter().any(|statement| match statement {
            Statement::ExpressionStatement(statement) => expression_is_jsx(&statement.expression),
            Statement::ReturnStatement(statement) => {
                statement.argument.as_ref().is_some_and(expression_is_jsx)
            }
            _ => false,
        })
    })
}

fn expression_is_jsx(expression: &Expression<'_>) -> bool {
    match expression {
        Expression::JSXElement(_) | Expression::JSXFragment(_) => true,
        Expression::ParenthesizedExpression(expression) => {
            expression_is_jsx(&expression.expression)
        }
        _ => false,
    }
}

fn binding_identifier_name<'a>(pattern: &'a BindingPattern<'a>) -> Option<&'a str> {
    match pattern {
        BindingPattern::BindingIdentifier(identifier) => Some(identifier.name.as_str()),
        _ => None,
    }
}

fn call_name<'a>(call: &'a CallExpression<'a>) -> Option<&'a str> {
    match &call.callee {
        Expression::Identifier(identifier) => Some(identifier.name.as_str()),
        _ => None,
    }
}

fn reject_removed_apis_in_program(program: &Program<'_>) -> CompilerResult<()> {
    let mut visitor = RemovedAuthoringApiVisitor { error: None };
    visitor.visit_program(program);
    visitor.error.map_or(Ok(()), Err)
}

/// How every name starts that generated code puts next to authored code.
const RESERVED_NAME_PREFIX: &str = "__naos";

/// Rejects authored variables that a generated helper import or local could
/// collide with. Strings, properties and exported names are free to use it.
fn reject_reserved_names(program: &Program<'_>) -> CompilerResult<()> {
    let mut visitor = ReservedNameVisitor { found: None };
    visitor.visit_program(program);
    visitor.found.map_or(Ok(()), |(name, span)| {
        Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_RESERVED_NAME,
            format!(
                "`{name}` starts with `__naos`, which is reserved for names in generated code."
            ),
            DIAGNOSTIC_HINT_RESERVED_NAME,
            SourceSpan::from_oxc(span).to_diagnostic(),
        ))
    })
}

struct ReservedNameVisitor {
    found: Option<(String, Span)>,
}

impl ReservedNameVisitor {
    /// `name` is decoded, so an escaped spelling counts as well.
    fn check(&mut self, name: &str, span: Span) {
        if self.found.is_none() && name.starts_with(RESERVED_NAME_PREFIX) {
            self.found = Some((name.to_owned(), span));
        }
    }
}

impl<'a> Visit<'a> for ReservedNameVisitor {
    fn visit_binding_identifier(&mut self, identifier: &BindingIdentifier<'a>) {
        self.check(identifier.name.as_str(), identifier.span);
    }

    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        self.check(identifier.name.as_str(), identifier.span);
    }
}

struct RemovedAuthoringApiVisitor {
    error: Option<CompilerError>,
}

impl<'a> Visit<'a> for RemovedAuthoringApiVisitor {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if self.error.is_none() {
            self.error = removed_authoring_api_for_call(call);
        }
        if self.error.is_none() {
            walk::walk_call_expression(self, call);
        }
    }
}

fn reject_removed_call(call: &CallExpression<'_>) -> CompilerResult<()> {
    removed_authoring_api_for_call(call).map_or(Ok(()), Err)
}

fn removed_authoring_api_for_call(call: &CallExpression<'_>) -> Option<CompilerError> {
    if call_name(call) == Some("component") {
        return Some(removed_authoring_api_with_span(
            "component() was removed from the Naos authoring API. Export a PascalCase function component instead.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    if call_name(call) == Some("signal") {
        return Some(removed_authoring_api_with_span(
            "signal() was removed from the Naos authoring API. Use state() for local component state.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    if call_name(call) == Some("useHost") {
        return Some(removed_authoring_api_with_span(
            "useHost() was removed from the Naos authoring API. Use host() instead.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    if is_prop_call(call) {
        return Some(removed_authoring_api_with_span(
            "prop.*() and prop() were removed from the Naos authoring API. Declare props with typed function parameters instead.",
            SourceSpan::from_oxc(call.span).to_diagnostic(),
        ));
    }
    None
}

fn is_prop_call(call: &CallExpression<'_>) -> bool {
    if call_name(call) == Some("prop") {
        return true;
    }
    let Expression::StaticMemberExpression(member) = &call.callee else {
        return false;
    };
    matches!(&member.object, Expression::Identifier(identifier) if identifier.name.as_str() == "prop")
}

fn contains_direct_call_in_body(body: &FunctionBody<'_>, name: &str) -> bool {
    let mut visitor = DirectCallVisitor { name, found: false };
    visitor.visit_function_body(body);
    visitor.found
}

struct DirectCallVisitor<'a> {
    name: &'a str,
    found: bool,
}

impl<'a> Visit<'a> for DirectCallVisitor<'_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        self.found |= call_name(call) == Some(self.name);
        if !self.found {
            walk::walk_call_expression(self, call);
        }
    }
}

/// Reads the static `event(name, options)` dispatch flags. Only an object
/// literal with boolean literal `bubbles`, `cancelable`, and `composed` is
/// accepted: the flags are fixed into the generated emitter.
fn capture_event_dispatch_options(
    local_name: &str,
    argument: &Argument<'_>,
) -> CompilerResult<EventDispatchOptions> {
    let invalid = |detail: &str, span: Span| {
        unsupported_setup_statement(
            format!(
                "event() options for `{local_name}` {detail}: use an object literal with boolean literal `bubbles`, `cancelable`, and `composed`."
            ),
            span,
        )
    };
    let Some(Expression::ObjectExpression(object)) = argument
        .as_expression()
        .map(Expression::get_inner_expression)
    else {
        return Err(invalid("must be a static object literal", argument.span()));
    };
    let mut options = EventDispatchOptions::default();
    for property in &object.properties {
        let property = match property {
            ObjectPropertyKind::ObjectProperty(property) => property,
            ObjectPropertyKind::MethodProperty(method) => {
                return Err(invalid("need a boolean literal", method.span));
            }
            ObjectPropertyKind::SpreadProperty(spread) => {
                return Err(invalid("can't use spread", spread.span));
            }
        };
        if property.key.is_computed() {
            return Err(invalid("can't use computed keys", property.span));
        }
        let Some(key) = property_key_name(&property.key) else {
            return Err(invalid("need static option names", property.span));
        };
        let slot = match key {
            "bubbles" => &mut options.bubbles,
            "cancelable" => &mut options.cancelable,
            "composed" => &mut options.composed,
            _ => {
                return Err(invalid(&format!("don't support `{key}`"), property.span));
            }
        };
        let Expression::BooleanLiteral(value) = property.value.get_inner_expression() else {
            return Err(invalid(
                &format!("need a boolean literal for `{key}`"),
                property.value.span(),
            ));
        };
        *slot = Some(value.value);
    }
    Ok(options)
}

fn argument_string_literal<'a>(argument: &'a Argument<'a>) -> Option<&'a str> {
    match argument {
        Argument::StringLiteral(literal) => literal.value.as_str(),
        _ => None,
    }
}

/// Returns the arrow function an authoring helper received, looking through
/// redundant parentheses. Anything else (function expressions, references,
/// calls) is not lowered by the compiler.
fn callback_arrow<'a, 'b>(argument: &'b Argument<'a>) -> Option<&'b ArrowFunctionExpression<'a>> {
    match argument.as_expression()?.without_parentheses() {
        Expression::ArrowFunctionExpression(arrow) => Some(arrow),
        _ => None,
    }
}

/// Captures the expression a `computed()` arrow returns, read from the OXC
/// node so nested arrows and parenthesized operands stay intact.
fn capture_computed_expression_source<'a, 'b>(
    source: &str,
    erasure: &TypeErasurePlan,
    argument: &'b Argument<'a>,
) -> CompilerResult<(String, &'b Expression<'a>)> {
    let callback_span = SourceSpan::from_oxc(argument.span()).to_diagnostic();
    let Some(arrow) = callback_arrow(argument) else {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() requires an arrow function callback.",
            DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
            callback_span,
        ));
    };
    if arrow.r#async {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() callbacks must be synchronous; an async callback would cache a Promise.",
            DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
            callback_span,
        ));
    }
    if !arrow.params.items.is_empty() || arrow.params.rest.is_some() {
        // Only the returned expression is emitted, so parameters (and any
        // default values that read reactive sources) would be lost.
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() callbacks must not declare parameters.",
            DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
            callback_span,
        ));
    }
    let Some(expression) = arrow.get_expression() else {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() must use an expression body in the current compiler milestone.",
            DIAGNOSTIC_HINT_COMPUTED_CALLBACK,
            callback_span,
        ));
    };
    let inner = expression.without_parentheses();
    Ok((
        erased_source_span(source, erasure, SourceSpan::from_oxc(inner.span()))?.into_owned(),
        inner,
    ))
}

/// Captures an `effect()`, `onConnected()`, or `onDisconnected()` callback as
/// the authored arrow function, verbatim. Generated code calls it as-is, so
/// `async`, expression bodies, nested arrows, early returns, local
/// declarations, and whitespace inside template literals keep their meaning.
fn capture_callback_arrow_source<'a, 'b>(
    source: &str,
    erasure: &TypeErasurePlan,
    helper: &str,
    argument: &'b Argument<'a>,
) -> CompilerResult<(String, &'b ArrowFunctionExpression<'a>)> {
    let Some(arrow) = callback_arrow(argument) else {
        let (code, hint) = if helper == "effect" {
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
                DIAGNOSTIC_HINT_EFFECT_CALLBACK,
            )
        } else {
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                DIAGNOSTIC_HINT_LIFECYCLE_CALLBACK,
            )
        };
        return Err(unsupported_with_code_and_span(
            code,
            format!("{helper}() requires an arrow function callback."),
            hint,
            SourceSpan::from_oxc(argument.span()).to_diagnostic(),
        ));
    };
    if helper == "effect" && (!arrow.params.items.is_empty() || arrow.params.rest.is_some()) {
        // Effects run with no arguments, and dependency analysis reads only
        // the body, so a parameter default would read sources untracked.
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
            "effect() callbacks must not declare parameters.",
            DIAGNOSTIC_HINT_EFFECT_CALLBACK,
            SourceSpan::from_oxc(argument.span()).to_diagnostic(),
        ));
    }
    Ok((
        erased_source_span(source, erasure, SourceSpan::from_oxc(arrow.span))?.into_owned(),
        arrow,
    ))
}

fn unsupported_with_optional_span(
    code: &'static str,
    message: impl Into<String>,
    hint: &'static str,
    span: Option<DiagnosticSpan>,
) -> CompilerError {
    let message = message.into();
    match span {
        Some(span) => unsupported_with_code_and_span(code, message, hint, span),
        None => unsupported_with_code(code, message, hint),
    }
}

fn source_span(source: &str, span: SourceSpan) -> CompilerResult<&str> {
    source
        .get(span.start..span.end)
        .ok_or_else(|| unsupported("OXC AST span did not align with source text."))
}

fn trim_raw_span(source: &str, span: SourceSpan) -> CompilerResult<SourceSpan> {
    let raw = source_span(source, span)?;
    let trimmed_start = raw.trim_start();
    let leading = raw.len() - trimmed_start.len();
    let trimmed = trimmed_start.trim_end();
    Ok(SourceSpan {
        start: span.start + leading,
        end: span.start + leading + trimmed.len(),
    })
}

fn erased_source_span<'a>(
    source: &'a str,
    erasure: &TypeErasurePlan,
    span: SourceSpan,
) -> CompilerResult<Cow<'a, str>> {
    if span.end > source.len() || span.start > span.end {
        return Err(unsupported("OXC AST span did not align with source text."));
    }
    Ok(erasure.slice(source, span.start, span.end))
}

fn strip_type_argument_delimiters(source: &str) -> &str {
    let trimmed = source.trim();
    if trimmed.starts_with('<') && trimmed.ends_with('>') {
        return trimmed[1..trimmed.len() - 1].trim();
    }
    trimmed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nesting_depth_guard_stops_descending_at_limit_for_dotted_type_chains() {
        let chain = ".B".repeat(MAX_AST_DEPTH + 500);
        for source in [
            format!("type T = A{chain}\nexport function C() {{ return <p /> }}\n"),
            format!("type T = import(\"m\").A{chain}\nexport function C() {{ return <p /> }}\n"),
        ] {
            let allocator = Allocator::default();
            let parsed = Parser::new(&allocator, &source, SourceType::tsx()).parse();
            assert!(
                parsed.diagnostics.is_empty(),
                "chain fixture should parse: {:?}",
                parsed.diagnostics
            );
            let mut guard = NestingDepthGuard::default();
            guard.visit_program(&parsed.program);
            assert!(guard.exceeded_at.is_some());
            assert!(guard.max_depth <= MAX_AST_DEPTH + 2);
        }
    }

    #[test]
    fn computed_string_literal_keys_work_in_options_and_form_control() {
        let define_source = r#"
            export const options = { ["define"]: false };
            export function Probe() {
              return <p>ok</p>;
            }
        "#;
        let define_facts = analyze_module(define_source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
            .expect("computed string literal `define` option should analyze");
        assert!(!define_facts.component_options.define);

        let styles_source = r#"
            import css from "./probe.css?inline";
            export const options = { ["styles"]: [css] };
            export function Probe() {
              return <p>ok</p>;
            }
        "#;
        let styles_facts = analyze_module(styles_source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
            .expect("computed string literal `styles` option should analyze");
        assert_eq!(styles_facts.component_options.styles, vec!["css"]);

        let form_source = r#"
            import { formControl } from "@naos-ui/core";
            export function Probe() {
              const control = formControl({ ["value"]: () => "hi" });
              return <input />;
            }
        "#;
        let form_facts = analyze_module(form_source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
            .expect("computed string literal `value` option in formControl should analyze");
        let controls = &form_facts.function_components[0].semantics.form_controls;
        assert_eq!(controls.len(), 1);
        assert_eq!(controls[0].value_expression, "\"hi\"");
    }

    #[test]
    fn component_options_reject_method_and_accessor_properties() {
        for source in [
            r#"
                export const options = { get define() { return false } };
                export function Probe() {
                  return <p>ok</p>;
                }
            "#,
            r#"
                export const options = { get styles() { return [] } };
                export function Probe() {
                  return <p>ok</p>;
                }
            "#,
            r#"
                export const options = { reflect() { return true } };
                export function Probe() {
                  return <p>ok</p>;
                }
            "#,
            r#"
                export const options = { get shadow() { return false } };
                export function Probe() {
                  return <p>ok</p>;
                }
            "#,
        ] {
            let error = analyze_module(source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
                .expect_err("method/accessor component option should be rejected");
            assert_eq!(
                error.diagnostics("probe.wc.tsx")[0].code,
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS
            );
        }
    }

    #[test]
    fn form_control_method_option_reports_arrow_function_diagnostic() {
        let source = r#"
            import { formControl } from "@naos-ui/core";
            export function Probe() {
              const control = formControl({ value() { return "x" } });
              return <input />;
            }
        "#;
        let error = analyze_module(source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
            .expect_err("method shorthand in formControl() should be rejected");
        let message = &error.diagnostics("probe.wc.tsx")[0].message;
        assert!(
            message.contains("formControl() option `value` requires an arrow function."),
            "unexpected diagnostic: {message}"
        );

        let disabled_source = r#"
            import { formControl } from "@naos-ui/core";
            export function Probe({ disabled = false }: { disabled?: boolean }) {
              const control = formControl({
                value: () => "x",
                get disabled() { return disabled },
              });
              return <input />;
            }
        "#;
        let disabled_error =
            analyze_module(disabled_source, "probe.wc.tsx", AnalysisMode::ModuleOnly)
                .expect_err("accessor `disabled` option in formControl() should be rejected");
        let disabled_message = &disabled_error.diagnostics("probe.wc.tsx")[0].message;
        assert!(
            disabled_message
                .contains("formControl() option `disabled` must be a boolean prop identifier"),
            "unexpected diagnostic: {disabled_message}"
        );
    }
}
