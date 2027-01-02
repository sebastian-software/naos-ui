use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    CallExpression, ChainElement, Expression, IdentifierReference, JSXExpression,
    ObjectPropertyKind, PropertyKey,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use oxc_syntax::scope::ScopeFlags;

use crate::ast::{AnalysisMode, AstMetadata};
use crate::error::{
    CompilerError, CompilerResult, DIAGNOSTIC_CODE_INVALID_DOM_BACKEND,
    DIAGNOSTIC_CODE_TEMPLATE_BACKEND_INELIGIBLE, DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
    DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER, DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
    DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH, DIAGNOSTIC_HINT_CONDITIONAL_JSX,
    DIAGNOSTIC_HINT_LISTS, DIAGNOSTIC_HINT_SHOW, DIAGNOSTIC_HINT_SWITCH,
    DIAGNOSTIC_HINT_VIRTUAL_CONTAINER, dsd_input, unsupported, unsupported_at,
    unsupported_with_code, unsupported_with_code_at,
};
use crate::model::{
    AttributeValue, CompileMode, ComponentModule, DeclarativeShadowDomRenderResult, DiagnosticSpan,
    EventDefinition, KeyedSelectorDefinition, PackageContext, PropDefinition, PropKind,
    TemplateAttribute, TemplateChild, TemplateElement, TemplateEventHandler, TemplateList,
    TemplateListKey, TemplateListKind, TemplateListMotion, TemplateListVirtual,
    TemplateListVirtualAnchor, TemplateListVirtualAxis, TemplateListVirtualLayout,
    TemplateListVirtualNumber, TemplateListVirtualScaled, TemplateListVirtualScroller,
    TransformResult,
};
use crate::naming::{
    custom_element_tag_for_component, event_name_from_attribute, is_pascal_case_identifier,
    is_valid_custom_element_name, kebab_case_identifier,
};
use crate::parse::analyze_component_module_with_metadata;
use crate::source_map::source_map_for_transform_with_spans;
use crate::strip_types::TypeErasurePlan;
use serde_json::Value as JsonValue;

mod dependencies;
mod dom_build;
mod lowering;
mod static_eval;

#[cfg(test)]
use dependencies::identifier_uses;
use dependencies::{
    DependencyCache, computed_dependencies, effect_dependencies, expression_dependencies,
    expression_dependencies_without_keyed_selectors, expression_uses_any_identifier,
};
pub(crate) use dependencies::{
    IdentifierUse, identifier_uses_from_arguments, identifier_uses_from_expression,
    identifier_uses_from_statements, merge_pure_calls,
};
use dom_build::{DomChild, DomOp, branch_build_lines, dom_build_lines, dom_expression};
use lowering::{LoweredCode, LoweringEnv, LoweringUsage};
pub(crate) use static_eval::{StaticExpr, lower_static_expr};
use static_eval::{StaticValue, evaluate_expression_with_metadata};

/// Transforms a TSX module into a native Custom Element JavaScript module.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails or the TSX template uses a
/// pattern outside the current compiler milestone.
pub fn transform_component_module(
    source: &str,
    filename: &str,
    package: &PackageContext,
) -> CompilerResult<TransformResult> {
    transform_component_module_with_dom_backend(source, filename, package, DomBackend::Imperative)
}

/// Selects the DOM construction backend used for a component transform.
///
/// `Imperative` preserves the established statement-by-statement output.
/// `Template` requires a parser-safe complete component shape. `Auto` compares
/// both generated candidates and selects templates only when they are at least
/// five percent smaller before minification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DomBackend {
    /// Let the compiler choose a profitable eligible template backend.
    Auto,
    /// Always emit imperative DOM construction.
    Imperative,
    /// Require reusable HTML template construction.
    Template,
}

impl DomBackend {
    /// Parses the stable toolchain option accepted by the native and WASM boundaries.
    pub fn parse(value: Option<&str>) -> CompilerResult<Self> {
        match value.unwrap_or("imperative") {
            "auto" => Ok(Self::Auto),
            "imperative" => Ok(Self::Imperative),
            "template" => Ok(Self::Template),
            value => Err(unsupported_with_code(
                DIAGNOSTIC_CODE_INVALID_DOM_BACKEND,
                format!(
                    "Unknown domBackend `{value}`. Expected `auto`, `imperative`, or `template`."
                ),
                "Pass domBackend as `auto`, `imperative`, or `template`.",
            )),
        }
    }
}

impl CompileMode {
    /// Parses the stable compilation mode option accepted by the native and WASM boundaries.
    pub fn parse(value: Option<&str>) -> CompilerResult<Self> {
        match value.unwrap_or("auto") {
            "development" => Ok(Self::Development),
            "production" => Ok(Self::Production),
            "auto" => Ok(Self::Auto),
            value => Err(unsupported(format!(
                "Unknown mode `{value}`. Expected `development`, `production`, or `auto`."
            ))),
        }
    }
}

/// Transforms a TSX module with an explicit DOM construction backend.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the requested backend is not
/// eligible for the complete component, or code generation fails.
pub fn transform_component_module_with_dom_backend(
    source: &str,
    filename: &str,
    package: &PackageContext,
    dom_backend: DomBackend,
) -> CompilerResult<TransformResult> {
    transform_component_module_with_options(source, filename, package, dom_backend, true)
}

/// Transforms a TSX module with explicit DOM backend and source-map controls.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the requested backend is not
/// eligible for the complete component, code generation fails, or component
/// code uses non-erasable TypeScript syntax.
pub fn transform_component_module_with_options(
    source: &str,
    filename: &str,
    package: &PackageContext,
    dom_backend: DomBackend,
    sourcemap: bool,
) -> CompilerResult<TransformResult> {
    transform_component_module_with_mode(
        source,
        filename,
        package,
        dom_backend,
        sourcemap,
        CompileMode::Auto,
    )
}

/// Transforms a TSX module with explicit DOM backend, source-map, and
/// compilation mode controls.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the requested backend is not
/// eligible for the complete component, code generation fails, or component
/// code uses non-erasable TypeScript syntax.
pub fn transform_component_module_with_mode(
    source: &str,
    filename: &str,
    package: &PackageContext,
    dom_backend: DomBackend,
    sourcemap: bool,
    mode: CompileMode,
) -> CompilerResult<TransformResult> {
    let analyzed = analyze_component_module_with_metadata(
        source,
        filename,
        package,
        AnalysisMode::Codegen { sourcemap },
    )?;
    let module = &analyzed.module;
    let metadata = Some(&analyzed.metadata);
    let code = match dom_backend {
        DomBackend::Imperative => {
            let mut imperative_generator = CodeGenerator::new(module, metadata).with_mode(mode);
            imperative_generator.generate(&module.template)?
        }
        DomBackend::Template => {
            template_backend_eligibility(module, metadata)?;
            let mut template_generator =
                CodeGenerator::with_template_backend(module, metadata).with_mode(mode);
            template_generator.generate(&module.template)?
        }
        DomBackend::Auto => {
            let mut imperative_generator = CodeGenerator::new(module, metadata).with_mode(mode);
            let imperative_code = imperative_generator.generate(&module.template)?;
            match template_backend_eligibility(module, metadata) {
                Ok(()) => {
                    let mut template_generator = CodeGenerator::with_template_backend_and_cache(
                        module,
                        metadata,
                        imperative_generator.dependency_cache,
                    )
                    .with_mode(mode);
                    let template_code = template_generator.generate(&module.template)?;
                    if template_code.len() * 100 <= imperative_code.len() * 95 {
                        template_code
                    } else {
                        imperative_code
                    }
                }
                Err(_) => imperative_code,
            }
        }
    };
    if let Some(error) = analyzed.metadata.type_erasure.unsupported_error() {
        return Err(error);
    }
    let map = sourcemap.then(|| {
        source_map_for_transform_with_spans(
            source,
            filename,
            &code,
            &analyzed.metadata.jsx_expression_spans,
            &analyzed.metadata.type_erasure,
        )
    });
    let has_changed = code != source;
    Ok(TransformResult {
        code,
        map,
        has_changed,
        tag_name: module.tag_name.clone(),
        class_name: module.class_name.clone(),
        export_name: module.export_name.clone(),
        shadow: module.options.shadow,
        define: module.options.define,
        form_associated: !module.form_controls.is_empty(),
        form_model: module
            .form_controls
            .first()
            .and_then(|form| form.model)
            .map(|model| model.properties().0.to_owned()),
        style_imports: module.style_imports.clone(),
        props: module.props.clone(),
        events: module.events.clone(),
        package: module.package.clone(),
    })
}

/// Prerenders a TSX module into Declarative Shadow DOM host HTML.
///
/// The `props_json` argument is an optional JSON object with initial host prop
/// values. The returned host HTML uses Declarative Shadow DOM.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the template cannot be parsed,
/// or `props_json` is not a JSON object.
pub fn render_declarative_shadow_dom_module(
    source: &str,
    filename: &str,
    package: &PackageContext,
    props_json: Option<&str>,
) -> CompilerResult<DeclarativeShadowDomRenderResult> {
    render_declarative_shadow_dom_module_with_inline_styles(
        source, filename, package, props_json, None,
    )
}

/// Prerenders a TSX module with explicit inline style values.
///
/// The `inline_styles_json` argument is an optional JSON object keyed by local
/// `?inline` style import binding names.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the template cannot be parsed,
/// `props_json` is not a JSON object, or `inline_styles_json` is not a string
/// object.
pub fn render_declarative_shadow_dom_module_with_inline_styles(
    source: &str,
    filename: &str,
    package: &PackageContext,
    props_json: Option<&str>,
    inline_styles_json: Option<&str>,
) -> CompilerResult<DeclarativeShadowDomRenderResult> {
    let analyzed =
        analyze_component_module_with_metadata(source, filename, package, AnalysisMode::Prerender)?;
    let props = parse_prerender_props(props_json)?;
    let inline_styles = parse_inline_styles(inline_styles_json)?;
    let mut renderer = DeclarativeShadowDomRenderer::new(
        &analyzed.module,
        Some(&analyzed.metadata),
        props,
        inline_styles,
    )?;
    let (fields, rejected) = match hydrated_fields(&analyzed.module) {
        Ok(fields) => (Some(fields), None),
        Err(error) => (None, Some(error)),
    };
    renderer.hydrated_fields = fields;
    let result = renderer.render(&analyzed.module.template)?;
    // The client build rejects this component too.
    rejected.map_or(Ok(result), Err)
}

/// The node and text fields a client build of `module` resolves during
/// hydration, with either DOM backend: the prerender marks only these.
/// Computed in a direct `O(nodes)` walk over `module.template` instead of
/// running full client JS code generation. Fails for virtual lists that the
/// client build rejects.
fn hydrated_fields(module: &ComponentModule) -> CompilerResult<BTreeSet<String>> {
    let mut collector = HydratedFieldsCollector::new(module);
    collector.visit_element(&module.template)?;
    Ok(collector.fields)
}

struct HydratedFieldsCollector<'a> {
    module: &'a ComponentModule,
    next_node_index: usize,
    next_text_index: usize,
    svg_children: bool,
    ancestors: Vec<ElementAncestor>,
    fields: BTreeSet<String>,
}

impl<'a> HydratedFieldsCollector<'a> {
    fn new(module: &'a ComponentModule) -> Self {
        Self {
            module,
            next_node_index: 0,
            next_text_index: 0,
            svg_children: false,
            ancestors: Vec::new(),
            fields: BTreeSet::new(),
        }
    }

    fn visit_element(&mut self, element: &TemplateElement) -> CompilerResult<()> {
        if element.tag_name == "Show" {
            let _ = required_expression_attribute(element, "when")?;
            let index = self.next_node_index;
            self.next_node_index += 1;
            self.fields.insert(format!("node{index}Content"));
            self.fields.insert(format!("node{index}Fallback"));
            for child in &element.children {
                self.visit_child(child, element.span)?;
            }
            if let Some(fallback) = optional_attribute(element, "fallback") {
                self.visit_show_fallback(fallback, element.span)?;
            }
            return Ok(());
        }
        if element.tag_name == "Switch" {
            let matches = parse_switch_matches(element)?;
            let index = self.next_node_index;
            self.next_node_index += 1;
            for (match_index, switch_match) in matches.iter().enumerate() {
                self.fields.insert(format!("node{index}Match{match_index}"));
                for child in &switch_match.children {
                    self.visit_child(child, element.span)?;
                }
            }
            return Ok(());
        }
        if element.tag_name == "Match" {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> can only be used as a direct child of <Switch>.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        if element.tag_name == "For" {
            let renderer = parse_for_renderer(element)?;
            return self.visit_list(renderer, None);
        }
        if element.tag_name == "Index" {
            let renderer = parse_index_renderer(element)?;
            return self.visit_list(renderer, None);
        }

        let index = self.next_node_index;
        self.next_node_index += 1;
        let field = format!("node{index}");
        let tag_name = component_element_tag_name(self.module, element)?;
        if element
            .attributes
            .iter()
            .any(template_attribute_requires_hole)
        {
            self.fields.insert(field.clone());
        }

        self.ancestors.push(ElementAncestor::new(
            element,
            tag_name.to_ascii_lowercase(),
            field.clone(),
        ));

        let parent_svg = self.svg_children;
        let is_svg_element = parent_svg || is_svg_root(&tag_name);
        self.svg_children =
            is_svg_root(&tag_name) || (parent_svg && !is_svg_html_integration_point(&tag_name));

        let result = if let Some(list) = sole_list_child(element) {
            self.visit_sole_list(list, &field)
        } else if text_only_element_kind(&tag_name, is_svg_element).is_some()
            && children_are_text_only(&element.children)
        {
            self.visit_text_only_children(&field, &element.children);
            Ok(())
        } else {
            for child in &element.children {
                self.visit_child(child, element.span)?;
            }
            Ok(())
        };

        self.svg_children = parent_svg;
        self.ancestors.pop();
        result
    }

    fn visit_sole_list(&mut self, child: &TemplateChild, parent_field: &str) -> CompilerResult<()> {
        match child {
            TemplateChild::List(renderer) => self.visit_list(renderer, Some(parent_field)),
            TemplateChild::Element(element) if element.tag_name == "For" => {
                let renderer = parse_for_renderer(element)?;
                self.visit_list(renderer, Some(parent_field))
            }
            TemplateChild::Element(element) => {
                let renderer = parse_index_renderer(element)?;
                self.visit_list(renderer, Some(parent_field))
            }
            TemplateChild::Expression(_) | TemplateChild::Text(_) => Ok(()),
        }
    }

    fn visit_list(
        &mut self,
        renderer: &TemplateList,
        parent_alias: Option<&str>,
    ) -> CompilerResult<()> {
        let index = self.next_node_index;
        self.next_node_index += 1;
        let field = format!("node{index}");
        self.fields.insert(field);
        if let Some(parent_field) = parent_alias {
            self.fields.insert(parent_field.to_owned());
        }
        if let Some(config) = renderer.r#virtual.as_deref()
            && let VirtualAriaMode::TableRow {
                rowcount_target_field: Some(field),
                ..
            } = resolve_virtual_aria_mode(
                &self.ancestors,
                config,
                parent_alias.is_some(),
                &renderer.template,
                renderer.span,
            )?
        {
            self.fields.insert(field);
        }
        Ok(())
    }

    fn visit_text_only_children(&mut self, parent_field: &str, children: &[TemplateChild]) {
        let mut significant = false;
        let mut has_dynamic = false;
        for child in children {
            match child {
                TemplateChild::Text(text) => {
                    if jsx_text_literal(text).is_some() {
                        significant = true;
                    }
                }
                TemplateChild::Expression(expression) => {
                    if !expression.trim().is_empty() {
                        significant = true;
                        has_dynamic = true;
                    }
                }
                TemplateChild::Element(_) | TemplateChild::List(_) => {}
            }
        }
        if significant {
            let index = self.next_text_index;
            self.next_text_index += 1;
            if has_dynamic {
                self.fields.insert(format!("text{index}"));
                self.fields.insert(parent_field.to_owned());
            }
        }
    }

    fn visit_show_fallback(
        &mut self,
        attribute: &TemplateAttribute,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let TemplateAttribute::Named { value, .. } = attribute else {
            return Err(unsupported_at(
                "Show fallback does not support JSX spread attributes.",
                span,
            ));
        };
        match value {
            AttributeValue::Expression(expression) => {
                if !expression.trim().is_empty() {
                    let index = self.next_text_index;
                    self.next_text_index += 1;
                    self.fields.insert(format!("text{index}"));
                }
            }
            AttributeValue::Element(fallback) => self.visit_element(fallback)?,
            AttributeValue::Static(value) => {
                if jsx_text_literal(value).is_some() {
                    self.next_text_index += 1;
                }
            }
            AttributeValue::Boolean => {
                return Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                    "Show fallback must have a value.",
                    DIAGNOSTIC_HINT_SHOW,
                    span,
                ));
            }
            AttributeValue::EventHandler(_) => {
                return Err(unsupported_at(
                    "Show fallback cannot be an event handler.",
                    span,
                ));
            }
        }
        Ok(())
    }

    fn visit_child(
        &mut self,
        child: &TemplateChild,
        _parent_span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        match child {
            TemplateChild::Element(element) => self.visit_element(element),
            TemplateChild::List(renderer) => self.visit_list(renderer, None),
            TemplateChild::Expression(expression) => {
                if !expression.trim().is_empty() {
                    let index = self.next_text_index;
                    self.next_text_index += 1;
                    self.fields.insert(format!("text{index}"));
                }
                Ok(())
            }
            TemplateChild::Text(text) => {
                if jsx_text_literal(text).is_some() {
                    self.next_text_index += 1;
                }
                Ok(())
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ReactiveDependencies {
    Known(BTreeSet<String>),
    Unknown,
}

impl ReactiveDependencies {
    fn union(&self, other: &Self) -> Self {
        match (self, other) {
            (Self::Known(left), Self::Known(right)) => {
                Self::Known(left.union(right).cloned().collect())
            }
            _ => Self::Unknown,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct UpdateStep {
    lines: Vec<String>,
    dependencies: ReactiveDependencies,
    /// Single DOM target field written by this step, when it is a pure native
    /// write eligible for bitmask grouping (#531).
    target_node: Option<String>,
    /// True when reordering this step across other reorder-safe steps with
    /// disjoint target nodes preserves exact semantics.
    is_reorder_safe: bool,
}

impl UpdateStep {
    fn lines(lines: Vec<String>, dependencies: ReactiveDependencies) -> Self {
        Self {
            lines,
            dependencies,
            target_node: None,
            is_reorder_safe: false,
        }
    }

    fn reorder_safe(
        lines: Vec<String>,
        dependencies: ReactiveDependencies,
        target_node: String,
    ) -> Self {
        let is_reorder_safe = matches!(dependencies, ReactiveDependencies::Known(_));
        Self {
            lines,
            dependencies,
            target_node: Some(target_node),
            is_reorder_safe,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TemplateHole {
    field: String,
    path: Vec<usize>,
}

#[derive(Default)]
struct TemplateWalkNode {
    children: BTreeMap<usize, TemplateWalkNode>,
    fields: Vec<String>,
}

/// The dirty mask parameter of a list's row patch method. It is a reserved
/// name, because the method also writes new rows, with authored expressions
/// that may use a `dirty` of their own.
const ROW_DIRTY: &str = "__naosDirty";

/// Runtime helpers behind single generated DOM writes, imported when called.
const WRITE_HELPERS: &[&str] = &[
    "attrKeyword as __naosAttrKeyword",
    "attrValue as __naosAttrValue",
    "insertBranch as __naosInsertBranch",
    "control as __naosControl",
    "diffAttr as __naosDiffAttr",
    "el as __naosEl",
    "fill as __naosFill",
    "fillContent as __naosFillContent",
    "formHandle as __naosFormHandle",
    "hydrationNodes as __naosHydrationNodes",
    "hostId as __naosHostId",
    "inertEl as __naosInertEl",
    "lifecycleSignal as __naosLifecycleSignal",
    "listItems as __naosListItems",
    "mathEl as __naosMathEl",
    "setAttr as __naosSetAttr",
    "setAttrNS as __naosSetAttrNS",
    "setAttrsNS as __naosSetAttrsNS",
    "setBoolean as __naosSetBoolean",
    "setValue as __naosSetValue",
    "showBranch as __naosShowBranch",
    "showSvgBranch as __naosShowSvgBranch",
    "spreadCache as __naosSpreadCache",
    "svgEl as __naosSvgEl",
    "text as __naosText",
];

/// The runtime's description of a form model: its import and local name.
fn form_model_helper(model: crate::model::FormValueModel) -> (&'static str, &'static str) {
    match model {
        crate::model::FormValueModel::Value => {
            ("valueModel as __naosValueModel", "__naosValueModel")
        }
        crate::model::FormValueModel::Checked => {
            ("checkedModel as __naosCheckedModel", "__naosCheckedModel")
        }
    }
}

const TEMPLATE_WALK_INLINE_MAX_STEP: usize = 4;

fn emit_template_walk_node(
    node: &TemplateWalkNode,
    parent_expr: &str,
    next_var: &mut usize,
    lines: &mut Vec<String>,
) {
    let total = node.children.len();
    let mut previous: Option<(usize, String)> = None;
    for (order, (&child_index, child)) in node.children.iter().enumerate() {
        let is_last = order + 1 == total;
        let step = match &previous {
            Some((prev_index, _)) => child_index - prev_index,
            None => child_index,
        };
        let inline_expr = if step <= TEMPLATE_WALK_INLINE_MAX_STEP {
            Some(match &previous {
                Some((_, prev_var)) => format!("{prev_var}{}", ".nextSibling".repeat(step)),
                None => format!("{parent_expr}.firstChild{}", ".nextSibling".repeat(step)),
            })
        } else {
            None
        };

        if let Some(expr) = inline_expr {
            if is_last && child.children.is_empty() && child.fields.len() == 1 {
                lines.push(format!("this.#{} = {expr};", child.fields[0]));
            } else {
                let var = format!("n{}", *next_var);
                *next_var += 1;
                lines.push(format!("const {var} = {expr};"));
                for field in &child.fields {
                    lines.push(format!("this.#{field} = {var};"));
                }
                emit_template_walk_node(child, &var, next_var, lines);
                previous = Some((child_index, var));
            }
        } else {
            let var = format!("n{}", *next_var);
            *next_var += 1;
            match &previous {
                Some((_, prev_var)) => {
                    lines.push(format!("let {var} = {prev_var};"));
                }
                None => {
                    lines.push(format!("let {var} = {parent_expr}.firstChild;"));
                }
            }
            lines.push(format!(
                "for (let i = 0; i < {step}; i++) {var} = {var}.nextSibling;"
            ));
            for field in &child.fields {
                lines.push(format!("this.#{field} = {var};"));
            }
            emit_template_walk_node(child, &var, next_var, lines);
            previous = Some((child_index, var));
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct TemplatePlan {
    html: String,
    holes: Vec<TemplateHole>,
}

/// The content of a control-flow branch, left out of `mount()`.
struct LazyBranch {
    /// Node field of the branch's container, which `mount()` creates empty.
    field: String,
    /// Variable of that container in `ops`.
    variable: String,
    ops: Vec<DomOp>,
    listener_lines: Vec<String>,
    state: BranchState,
}

/// The field that says which branch of a `<Show>`/`<Switch>` is active.
struct BranchState {
    field: String,
    /// Its value while this branch is active.
    active: String,
    /// Its value while none is.
    none: &'static str,
}

impl LazyBranch {
    fn built_field(field: &str) -> String {
        format!("{field}Built")
    }

    /// `Node2Content` for the methods of `#node2Content`.
    fn method_name(&self) -> String {
        branch_method_name(&self.field)
    }

    /// Attaches the listeners once the nodes exist.
    fn wire_line(&self) -> Option<String> {
        (!self.listener_lines.is_empty()).then(|| format!("this.#wire{}();", self.method_name()))
    }

    /// Notes for each of `branches` whether its content exists.
    fn built_line(branches: &[Self], built: bool) -> String {
        let targets = branches
            .iter()
            .map(|branch| format!("this.#{} = ", Self::built_field(&branch.field)))
            .collect::<String>();
        format!("{targets}{built};")
    }
}

fn branch_method_name(field: &str) -> String {
    let mut name = field.to_owned();
    name[..1].make_ascii_uppercase();
    name
}

/// A branch whose content is built when it first opens.
struct BranchBuild {
    field: String,
}

impl BranchBuild {
    /// Builds the branch if `condition` opens it for the first time.
    fn when(&self, condition: &str) -> String {
        format!(
            "if ({condition} && !this.#{}) __naosInsertBranch(__naosInstance, this.#{}, this.#build{});",
            LazyBranch::built_field(&self.field),
            self.field,
            branch_method_name(&self.field)
        )
    }
}

struct CodeGenerator<'a> {
    module: &'a ComponentModule,
    metadata: Option<&'a AstMetadata>,
    mode: CompileMode,
    template_backend: bool,
    svg_children: bool,
    /// How children of the current element are parsed inside `<math>`.
    math_children: MathChildren,
    /// Whether children are SVG text content (inside `<text>`).
    svg_text: bool,
    /// Conditions of the enclosing `<Show>`/`<Switch>` branches, with their
    /// dependencies. Update steps emitted inside a branch run only while it
    /// is active, and again when it becomes active.
    branch_guards: Vec<(String, ReactiveDependencies)>,
    /// Fields holding the active branch of a `<Show>` or `<Switch>`, with
    /// their initial values.
    control_state_fields: Vec<(String, &'static str)>,
    template_plan: Option<TemplatePlan>,
    /// Lazily parsed static `<template>` fragments hoisted from maximal static
    /// subtrees in the imperative backend (#453).
    static_templates: Vec<String>,
    next_node_index: usize,
    next_text_index: usize,
    node_fields: Vec<String>,
    element_ref_names: Vec<String>,
    /// Virtual list record `Map` fields (`new Map()`).
    list_record_fields: Vec<String>,
    /// Non-virtual list record array fields (`[]`) for array-first reconciliation (#533).
    list_array_fields: Vec<String>,
    list_order_fields: Vec<String>,
    /// Rows of a virtual item-keyed list whose key an earlier row of the same
    /// update already used, released by the next update (#236).
    list_duplicate_fields: Vec<String>,
    /// List-level keyed-selector registrations emitted in `constructor()` (#533).
    list_keyed_registrations: Vec<String>,
    /// Node fields that name another generated node (a list rendering into its parent).
    node_aliases: Vec<(String, String)>,
    /// Module-level helpers emitted before the class (list row prototypes).
    module_prelude_lines: Vec<String>,
    /// Generated private methods (list row record factories, patchers, keyed updaters).
    list_methods: Vec<Vec<String>>,
    spread_fields: Vec<String>,
    style_cache_fields: Vec<String>,
    style_value_fields: Vec<String>,
    text_fields: Vec<String>,
    static_text_fields: Vec<(String, String)>,
    /// Text fields hydrated as the only child of a text-only element
    /// (`<textarea>`, `<style>`, ...), with that element's node field.
    parent_text_fields: Vec<(String, String)>,
    mount_ops: Vec<DomOp>,
    /// Branches of `<Show>` and `<Switch>` that are built when they first open.
    lazy_branches: Vec<LazyBranch>,
    ref_lines: Vec<String>,
    listener_lines: Vec<String>,
    form_enhancement_lines: Vec<String>,
    update_steps: Vec<UpdateStep>,
    uses_spread_attributes: bool,
    uses_style_objects: bool,
    uses_style_props: bool,
    /// Whether the element whose attributes are being emitted has a spread.
    element_has_spread: bool,
    /// Whether that element is a `<form>` whose `method` the compiler owns
    /// (see [`form_method_is_implicit`]).
    element_form_method_implicit: bool,
    /// Whether the element whose attributes are being emitted is an SVG or
    /// MathML element, where the HTML parser puts `xlink:*` and `xml:*`
    /// attributes in their namespaces (#508).
    foreign_attribute_owner: bool,
    uses_motion_flip: bool,
    uses_set_child_attr: bool,
    uses_set_child_prop: bool,
    /// Whether a child expression renders through `childText()` (#320).
    uses_child_text: bool,
    uses_list_reconciliation: bool,
    uses_reconcile_keyed_list: bool,
    uses_reconcile_keyed_list_pooled: bool,
    uses_duplicate_key_warning: bool,
    uses_list_event_listeners: bool,
    uses_pooled_event_listeners: bool,
    uses_delegated_rows: bool,
    uses_static_listen: bool,
    row_ref_count: usize,
    uses_list_jumps: bool,
    virtual_lists: Vec<VirtualListSpec>,
    keep_alive_lists: Vec<KeepAliveListSpec>,
    element_ancestors: Vec<ElementAncestor>,
    virtual_thead_row_index: Option<u32>,
    dependency_cache: DependencyCache,
    /// OXC AST lowering environment for direct reactive member accesses (#531).
    lowering_env: Option<LoweringEnv>,
    /// See [`Self::host_signal_needs_handle`].
    keeps_host_handle: bool,
    /// Tracks which private reactive fields/methods/helpers are actually used.
    lowering_usage: RefCell<LoweringUsage>,
    /// Pre-lowered `computed()` bodies (indexed by `module.computed`).
    lowered_computeds: Vec<LoweredCode>,
    /// True when any expression lowered inside `update()` needs `const __naosSelf = this;`.
    update_uses_self_alias: bool,
    /// True when any ref callback lowered inside `wire()` needs `const __naosSelf = this;`.
    ref_uses_self_alias: bool,
    /// True when any `<form action={...}>` expression needs `const __naosSelf = this;`.
    form_action_uses_self_alias: bool,
    /// Node and text fields read after `mount()`, recorded directly during
    /// code generation so `generate()` emits the module only once.
    read_fields: BTreeSet<String>,
    /// Node and text fields nothing reads after mount. They get no private
    /// field, no hydration lookup and no prerender marker (#452).
    elided_fields: BTreeSet<String>,
}

impl<'a> CodeGenerator<'a> {
    fn new(module: &'a ComponentModule, metadata: Option<&'a AstMetadata>) -> Self {
        Self::with_dependency_cache(module, metadata, DependencyCache::default())
    }

    fn with_dependency_cache(
        module: &'a ComponentModule,
        metadata: Option<&'a AstMetadata>,
        dependency_cache: DependencyCache,
    ) -> Self {
        Self {
            module,
            metadata,
            mode: CompileMode::Auto,
            template_backend: false,
            svg_children: false,
            math_children: MathChildren::Outside,
            svg_text: false,
            branch_guards: Vec::new(),
            control_state_fields: Vec::new(),
            template_plan: None,
            static_templates: Vec::new(),
            next_node_index: 0,
            next_text_index: 0,
            node_fields: Vec::new(),
            element_ref_names: Vec::new(),
            list_record_fields: Vec::new(),
            list_array_fields: Vec::new(),
            list_order_fields: Vec::new(),
            list_duplicate_fields: Vec::new(),
            list_keyed_registrations: Vec::new(),
            node_aliases: Vec::new(),
            module_prelude_lines: Vec::new(),
            list_methods: Vec::new(),
            spread_fields: Vec::new(),
            style_cache_fields: Vec::new(),
            style_value_fields: Vec::new(),
            text_fields: Vec::new(),
            static_text_fields: Vec::new(),
            parent_text_fields: Vec::new(),
            mount_ops: Vec::new(),
            lazy_branches: Vec::new(),
            ref_lines: Vec::new(),
            listener_lines: Vec::new(),
            form_enhancement_lines: Vec::new(),
            update_steps: Vec::new(),
            uses_spread_attributes: false,
            uses_style_objects: false,
            uses_style_props: false,
            element_has_spread: false,
            element_form_method_implicit: false,
            foreign_attribute_owner: false,
            uses_motion_flip: false,
            uses_set_child_attr: false,
            uses_set_child_prop: false,
            uses_child_text: false,
            uses_list_reconciliation: false,
            uses_reconcile_keyed_list: false,
            uses_reconcile_keyed_list_pooled: false,
            uses_duplicate_key_warning: false,
            uses_list_event_listeners: false,
            uses_pooled_event_listeners: false,
            uses_delegated_rows: false,
            uses_static_listen: false,
            row_ref_count: 0,
            uses_list_jumps: false,
            virtual_lists: Vec::new(),
            keep_alive_lists: Vec::new(),
            element_ancestors: Vec::new(),
            virtual_thead_row_index: None,
            dependency_cache,
            lowering_env: None,
            keeps_host_handle: false,
            lowering_usage: RefCell::new(LoweringUsage::default()),
            lowered_computeds: Vec::new(),
            update_uses_self_alias: false,
            ref_uses_self_alias: false,
            form_action_uses_self_alias: false,
            read_fields: BTreeSet::new(),
            elided_fields: BTreeSet::new(),
        }
    }

    fn with_template_backend(
        module: &'a ComponentModule,
        metadata: Option<&'a AstMetadata>,
    ) -> Self {
        let mut generator = Self::new(module, metadata);
        generator.template_backend = true;
        generator
    }

    fn with_template_backend_and_cache(
        module: &'a ComponentModule,
        metadata: Option<&'a AstMetadata>,
        dependency_cache: DependencyCache,
    ) -> Self {
        let mut generator = Self::with_dependency_cache(module, metadata, dependency_cache);
        generator.template_backend = true;
        generator
    }

    fn with_mode(mut self, mode: CompileMode) -> Self {
        self.mode = mode;
        self
    }

    fn mark_field_read(&mut self, field: &str) {
        self.read_fields.insert(field.to_owned());
    }

    fn generate(&mut self, root: &TemplateElement) -> CompilerResult<String> {
        self.generate_members(root)?;
        if self.host_signal_needs_handle() {
            let mut generator = Self::with_dependency_cache(
                self.module,
                self.metadata,
                std::mem::take(&mut self.dependency_cache),
            )
            .with_mode(self.mode);
            generator.template_backend = self.template_backend;
            generator.keeps_host_handle = true;
            *self = generator;
            self.generate_members(root)?;
        }
        self.elided_fields = self.unread_node_fields();
        self.emit_module()
    }

    /// The handle creates `host().signal` with its first use, whatever it is
    /// used for. Requested only after the host disconnected, the signal is
    /// already aborted and shared by all connections. So direct access may only
    /// skip the handle in a component that cannot reach the signal.
    fn host_signal_needs_handle(&self) -> bool {
        let usage = self.lowering_usage.borrow();
        usage.bypasses_host
            && (usage.reads_host_signal || usage.uses_host_call || usage.uses_host_escaped)
    }

    fn generate_members(&mut self, root: &TemplateElement) -> CompilerResult<()> {
        self.collect_element_refs(root)?;
        let mut env = LoweringEnv::new(self.module, &self.element_ref_names);
        env.keeps_host_handle = self.keeps_host_handle;
        self.lowering_env = Some(env);
        if self.template_backend {
            self.emit_template_root(root)?;
        } else if self
            .static_template_element_count(root, &[])
            .is_some_and(|count| count >= IMPERATIVE_STATIC_TEMPLATE_MIN_ELEMENTS)
        {
            let mut html = String::new();
            self.serialize_imperative_static_element(root, &mut html)?;
            let template_index = self.static_templates.len();
            self.static_templates.push(html);
            self.mount_ops
                .push(self.static_template_append("__naosInstance.root", template_index));
        } else {
            let root_variable = self.emit_element(root)?;
            self.mount_ops
                .push(DomOp::append_node("__naosInstance.root", &root_variable));
        }
        self.push_inspect_steps();
        self.prelower_component_bodies();
        Ok(())
    }

    /// Lowers non-template component bodies (state initializers, effects,
    /// lifecycle callbacks, form callbacks, and reachable computeds) before
    /// `emit_module()` so `lowering_usage` is complete when emitting imports
    /// and private fields.
    fn prelower_component_bodies(&mut self) {
        let Some(env) = self.lowering_env.as_ref() else {
            return;
        };
        for state in &self.module.states {
            let _ = env.lower(&state.initial_value, &[], &self.lowering_usage);
        }
        for callback in &self.module.connected_callbacks {
            let _ = env.lower_capturing(&callback.callback, &[], true, &self.lowering_usage);
        }
        for callback in &self.module.disconnected_callbacks {
            let _ = env.lower_capturing(&callback.callback, &[], true, &self.lowering_usage);
        }
        for effect in &self.module.effects {
            let _ = env.lower_capturing(&effect.callback, &[], true, &self.lowering_usage);
        }
        if let Some(form) = self.module.form_controls.first() {
            let _ = env.lower(&form.value_expression, &[], &self.lowering_usage);
            if let Some(state) = &form.state_expression {
                let _ = env.lower(state, &[], &self.lowering_usage);
            }
            for cb in [
                form.validate_callback.as_deref(),
                form.after_validate_callback.as_deref(),
                form.reset_callback.as_deref(),
                form.restore_callback.as_deref(),
            ]
            .into_iter()
            .flatten()
            {
                let _ = env.lower_capturing(cb, &[], true, &self.lowering_usage);
            }
        }
        // Any keyed selector used in a list registration reads its source state.
        for selector in &self.module.keyed_selectors {
            if let Some(state_idx) = self
                .module
                .states
                .iter()
                .position(|s| s.local_name == selector.source_name)
            {
                self.lowering_usage
                    .borrow_mut()
                    .states_read
                    .insert(state_idx);
            }
        }
        // Fixpoint-lower reachable `computed()` bodies so transitive state,
        // computed, event, and helper usages are all captured.
        let mut lowered: Vec<Option<LoweredCode>> =
            (0..self.module.computed.len()).map(|_| None).collect();
        loop {
            let pending: Vec<usize> = self
                .lowering_usage
                .borrow()
                .computeds_called
                .iter()
                .copied()
                .filter(|&idx| idx < lowered.len() && lowered[idx].is_none())
                .collect();
            if pending.is_empty() {
                break;
            }
            for idx in pending {
                let expr = &self.module.computed[idx].expression;
                let code = env.lower(expr, &[], &self.lowering_usage);
                lowered[idx] = Some(code);
            }
        }
        self.lowered_computeds = lowered
            .into_iter()
            .map(|entry| {
                entry.unwrap_or(LoweredCode {
                    code: String::new(),
                    uses_self_alias: false,
                })
            })
            .collect();
    }

    fn lower_expr(&self, source: &str, extra_shadowed: &[&str]) -> LoweredCode {
        match self.lowering_env.as_ref() {
            Some(env) => env.lower(source, extra_shadowed, &self.lowering_usage),
            None => LoweredCode {
                code: source.to_owned(),
                uses_self_alias: false,
            },
        }
    }

    /// Lowers a template expression used in `update()`. If the expression
    /// contains a nested function capturing component props (e.g. a callback
    /// prop `<Child onPick={() => pick(label)} />`), snapshots only those props.
    fn lower_update_expr(&mut self, source: &str) -> String {
        let Some(env) = self.lowering_env.as_ref() else {
            return source.to_owned();
        };
        let (lowered, captured) = env.lower_capturing(source, &[], false, &self.lowering_usage);
        self.update_uses_self_alias |= lowered.uses_self_alias;
        if captured.is_empty() {
            return lowered.code;
        }
        let params = captured
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(", ");
        let args = captured
            .iter()
            .map(|name| env.prop_read_expression(name, "this"))
            .collect::<Vec<_>>()
            .join(", ");
        format!("(({params}) => ({}))({args})", lowered.code)
    }

    /// Lowers a callback source (effect, listener, lifecycle, form callback),
    /// returning `(lowered_source, prop_snapshot_decls, uses_self_alias)`.
    fn lower_callback_body(
        &self,
        source: &str,
        extra_shadowed: &[&str],
    ) -> (String, Vec<String>, bool) {
        let Some(env) = self.lowering_env.as_ref() else {
            return (source.to_owned(), Vec::new(), false);
        };
        let (lowered, captured) =
            env.lower_capturing(source, extra_shadowed, true, &self.lowering_usage);
        let snapshots = captured
            .iter()
            .map(|prop_name| {
                format!(
                    "const {prop_name} = {};",
                    env.prop_read_expression(prop_name, "this")
                )
            })
            .collect();
        (lowered.code, snapshots, lowered.uses_self_alias)
    }

    /// Returns the compile-time source index (`0..N-1`) for a prop, state, or
    /// virtual list structural source (`#vlist:<field>`).
    fn source_index(&self, name: &str) -> Option<usize> {
        if let Some(index) = self
            .module
            .props
            .iter()
            .position(|prop| prop.local_name == name)
        {
            return Some(index);
        }
        let state_base = self.module.props.len();
        if let Some(index) = self
            .module
            .states
            .iter()
            .position(|state| state.local_name == name)
        {
            return Some(state_base + index);
        }
        let vlist_base = state_base + self.module.states.len();
        if let Some(field) = name.strip_prefix("#vlist:")
            && let Some(index) = self
                .virtual_lists
                .iter()
                .position(|spec| spec.field == field)
        {
            return Some(vlist_base + index);
        }
        None
    }

    fn total_sources(&self) -> usize {
        self.module.props.len() + self.module.states.len() + self.virtual_lists.len()
    }

    fn has_overflow_sources(&self) -> bool {
        self.total_sources() > 31
    }

    /// JS argument passed to `markDirty` / `markStateDirty` / `markStructuralDirty`:
    /// an SMI bit (`1 << idx`) for indices `0..30`, or a string literal for `>= 31`.
    fn source_bit_arg(&self, name: &str) -> String {
        match self.source_index(name) {
            Some(index) if index < 31 => format!("{}", 1u32 << index),
            _ => format!("\"{}\"", escape_js_string(name)),
        }
    }

    /// Transitive computed-slot invalidation bitmask for `source_name`.
    /// Bits `0..30` clear individual slots in `kernel.cValid`; bit 31 (negative
    /// i32) signals clearing `kernel.computed` when there are `> 31` computeds.
    fn computed_invalidation_mask(&self, source_name: &str) -> i32 {
        let mut mask: i32 = 0;
        for (index, computed) in self.module.computed.iter().enumerate() {
            let deps = computed_dependencies(
                &computed.local_name,
                self.module,
                &self.dependency_cache,
                self.metadata,
            );
            let depends = match deps {
                ReactiveDependencies::Unknown => true,
                ReactiveDependencies::Known(sources) => sources.contains(source_name),
            };
            if depends {
                if index < 31 {
                    mask |= 1i32 << index;
                } else {
                    mask |= i32::MIN;
                }
            }
        }
        mask
    }

    /// Splits a `Known` dependency set into an SMI bitmask (indices `0..30`)
    /// and sorted overflow source names (indices `>= 31` or unknown).
    fn partition_dependencies<'b>(&self, sources: &'b BTreeSet<String>) -> (u32, Vec<&'b str>) {
        let mut mask: u32 = 0;
        let mut overflow = Vec::new();
        for source in sources {
            match self.source_index(source) {
                Some(index) if index < 31 => mask |= 1u32 << index,
                _ => overflow.push(source.as_str()),
            }
        }
        (mask, overflow)
    }

    /// Bitmask guard expression for `dependencies` (against `dirty` and
    /// optional `dirtyOverflow`), or `None` when it runs on every flush.
    fn dirty_guard_expr(&self, dependencies: &ReactiveDependencies) -> Option<String> {
        self.guard_expr(dependencies, "dirty")
    }

    /// [`Self::dirty_guard_expr`] for a method whose parameters are `dirty`
    /// and `{dirty}Overflow`.
    fn guard_expr(&self, dependencies: &ReactiveDependencies, dirty: &str) -> Option<String> {
        match dependencies {
            ReactiveDependencies::Unknown => None,
            ReactiveDependencies::Known(sources) if sources.is_empty() => {
                Some(format!("{dirty} === -1"))
            }
            ReactiveDependencies::Known(sources) => {
                let (mask, overflow) = self.partition_dependencies(sources);
                let mut parts = Vec::new();
                if mask != 0 {
                    parts.push(format!("({dirty} & {mask})"));
                }
                if !overflow.is_empty() {
                    if mask == 0 {
                        parts.push(format!("{dirty} === -1"));
                    }
                    for name in overflow {
                        parts.push(format!(
                            "{dirty}Overflow?.has(\"{}\")",
                            escape_js_string(name)
                        ));
                    }
                }
                if parts.len() == 1 && mask != 0 {
                    // `if (dirty & 5)` avoids redundant double parentheses.
                    Some(format!("{dirty} & {mask}"))
                } else {
                    Some(parts.join(" || "))
                }
            }
        }
    }

    fn dirty_params(&self) -> &'static str {
        if self.has_overflow_sources() {
            "dirty, dirtyOverflow"
        } else {
            "dirty"
        }
    }

    /// Early-return statement when every guard in `dependencies` is known and clean.
    fn dirty_early_return_line(&self, dependencies: &[ReactiveDependencies]) -> Option<String> {
        let mut all_sources = BTreeSet::new();
        let mut has_known = false;
        for dep in dependencies {
            match dep {
                ReactiveDependencies::Known(sources) => {
                    has_known = true;
                    all_sources.extend(sources.iter().cloned());
                }
                ReactiveDependencies::Unknown => return None,
            }
        }
        if !has_known {
            return None;
        }
        let guard = self.dirty_guard_expr(&ReactiveDependencies::Known(all_sources))?;
        Some(format!("if (!({guard})) return;"))
    }

    /// Node and text fields only `#mount` and `#hydrate` would write.
    fn unread_node_fields(&self) -> BTreeSet<String> {
        let mut read = self.read_fields.clone();
        // Hydration reads a list's container field for the list field, and a
        // text-only element's field for its text child.
        let mut changed = true;
        while changed {
            changed = false;
            for (alias, target) in &self.node_aliases {
                if read.contains(alias.as_str()) && read.insert(target.clone()) {
                    changed = true;
                }
            }
            for (text, parent) in &self.parent_text_fields {
                if read.contains(text.as_str()) && read.insert(parent.clone()) {
                    changed = true;
                }
            }
        }
        self.node_fields
            .iter()
            .chain(&self.text_fields)
            .filter(|field| !read.contains(field.as_str()))
            .cloned()
            .collect()
    }

    fn is_elided(&self, field: &str) -> bool {
        self.elided_fields.contains(field)
    }

    fn emit_module(&self) -> CompilerResult<String> {
        let mut code = String::new();
        self.emit_style_imports(&mut code)?;
        self.emit_component_imports(&mut code)?;
        self.emit_module_statements(&mut code)?;
        self.emit_virtual_numbers(&mut code)?;
        self.emit_component_style_sheet(&mut code)?;
        self.emit_template_factory(&mut code)?;
        self.emit_kernel_spec(&mut code)?;
        self.emit_module_prelude(&mut code)?;
        writeln!(
            code,
            "class {} extends __naosElementBase() {{",
            self.module.class_name
        )
        .map_err(format_error)?;
        self.emit_fields(&mut code)?;
        self.emit_constructor(&mut code)?;
        self.emit_bindings(&mut code)?;
        self.emit_list_methods(&mut code)?;
        self.emit_lazy_branches(&mut code)?;
        writeln!(code, "}}").map_err(format_error)?;
        writeln!(
            code,
            "__naosSetupLifecycle({}{});",
            self.module.class_name,
            // `moveBefore()` (keyed list reorders) keeps this element
            // connected; refresh the cached scheduler depth without a
            // disconnect/connect pair (#534).
            if self.moves_without_lifecycle() {
                ", __naosConnectedMove"
            } else {
                ""
            }
        )
        .map_err(format_error)?;
        if !self.module.props.is_empty() {
            writeln!(
                code,
                "__naosDefineProps({}, __naosComponentSpec);",
                self.module.class_name
            )
            .map_err(format_error)?;
        }
        self.emit_exports(&mut code)?;
        let mut module = String::with_capacity(code.len() + 1024);
        self.emit_runtime_imports(&mut module, &code)?;
        module.push_str(&code);
        Ok(module)
    }

    /// Reads the module constants of `<For virtual>` options. A function at
    /// module scope, because no generated local shadows the authored names
    /// there, and because a constant from an import cycle may not have a value
    /// before the first list connects.
    fn emit_virtual_numbers(&self, code: &mut String) -> CompilerResult<()> {
        for spec in &self.virtual_lists {
            if !spec.numbers.is_empty() {
                writeln!(
                    code,
                    "const {} = () => ({{ {} }});",
                    spec.numbers_function(),
                    spec.numbers.join(", ")
                )
                .map_err(format_error)?;
            }
        }
        Ok(())
    }

    /// Module code outside the component, in source order, before the
    /// component spec so prop defaults can read module constants (#221).
    fn emit_module_statements(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.module_statements.is_empty() {
            return Ok(());
        }
        // Core's `clx` comes from the runtime; module code reads it by the
        // authored name.
        if let Some(clx_local) = &self.module.clx_local {
            writeln!(code, "const {clx_local} = __naosClx;").map_err(format_error)?;
        }
        for statement in &self.module.module_statements {
            // A statement that ended by ASI before other source must not run
            // into the next kept statement, for example `const a = 1` and `(f)()`.
            let terminator = if statement.source.ends_with(';') {
                ""
            } else {
                ";"
            };
            writeln!(code, "{}{terminator}", statement.source).map_err(format_error)?;
        }
        writeln!(code).map_err(format_error)?;
        Ok(())
    }

    fn emit_component_imports(&self, code: &mut String) -> CompilerResult<()> {
        // `emit_style_imports()` already loads the modules it names.
        let mut seen: BTreeSet<&str> = self
            .module
            .style_imports
            .iter()
            .map(|style_import| style_import.source.as_str())
            .collect();
        let mut emitted = false;
        for component_import in &self.module.component_imports {
            if !seen.insert(&component_import.source) {
                continue;
            }
            emitted = true;
            writeln!(
                code,
                "import \"{}\";",
                escape_js_string(&component_import.source)
            )
            .map_err(format_error)?;
        }
        if emitted {
            writeln!(code).map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_component_style_sheet(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.options.styles.is_empty() {
            return Ok(());
        }
        writeln!(
            code,
            "const __naosComponentStyles = __naosLazySheet([{}]);",
            self.module.options.styles.join(", ")
        )
        .map_err(format_error)?;
        writeln!(code).map_err(format_error)?;
        Ok(())
    }

    fn emit_template_factory(&self, code: &mut String) -> CompilerResult<()> {
        if let Some(plan) = &self.template_plan {
            writeln!(code, "let __naosTemplate;").map_err(format_error)?;
            writeln!(code, "function __naosGetTemplate() {{").map_err(format_error)?;
            // A tagged literal without substitutions: the runtime rejects plain
            // strings, so only compiler-written HTML reaches the template parser.
            writeln!(
                code,
                "  return (__naosTemplate ??= __naosCreateTemplate`{}`);",
                escape_js_template_literal(&plan.html)
            )
            .map_err(format_error)?;
            writeln!(code, "}}").map_err(format_error)?;
            writeln!(code).map_err(format_error)?;
        }
        if !self.static_templates.is_empty() {
            let names = (0..self.static_templates.len())
                .map(|index| format!("__naosStatic{index}"))
                .collect::<Vec<_>>()
                .join(", ");
            writeln!(code, "let {names};").map_err(format_error)?;
            writeln!(code).map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_template_root(&mut self, root: &TemplateElement) -> CompilerResult<()> {
        // Attribute emission can add mount steps for static values that follow
        // a spread. Keep those steps in `self.mount_ops`; `mount()` emits
        // the clone and direct firstChild/nextSibling hole walk ahead of them.
        let mount_ops_before_template = std::mem::take(&mut self.mount_ops);
        let mut plan = TemplatePlan::default();
        self.serialize_template_element(root, vec![0], &mut plan)?;
        let template_attribute_mount_ops = std::mem::take(&mut self.mount_ops);
        self.mount_ops = mount_ops_before_template;
        self.mount_ops.extend(template_attribute_mount_ops);
        self.template_plan = Some(plan);
        Ok(())
    }

    fn serialize_template_element(
        &mut self,
        element: &TemplateElement,
        path: Vec<usize>,
        plan: &mut TemplatePlan,
    ) -> CompilerResult<()> {
        if element.tag_name == "For" {
            let renderer = parse_for_renderer(element)?;
            return self.serialize_template_list(renderer, path, plan);
        }
        if element.tag_name == "Index" {
            let renderer = parse_index_renderer(element)?;
            return self.serialize_template_list(renderer, path, plan);
        }

        let index = self.next_node_index;
        self.next_node_index += 1;
        let field = format!("node{index}");
        let tag_name = self.element_tag_name(element)?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        let lower_tag = tag_name.to_ascii_lowercase();
        let ancestor = ElementAncestor::new(element, lower_tag.clone(), field.clone());
        let sole_list = sole_list_child(element);
        let needs_virtual_rowcount_hole = ancestor.is_table_or_grid()
            && !ancestor.has_aria_rowcount
            && ancestor.contains_virtual_list;
        let needs_hole = element
            .attributes
            .iter()
            .any(template_attribute_requires_hole)
            || sole_list.is_some()
            || needs_virtual_rowcount_hole;

        if needs_hole {
            self.node_fields.push(field.clone());
            plan.holes.push(TemplateHole {
                field: field.clone(),
                path: path.clone(),
            });
        }

        write!(plan.html, "<{tag_name}").map_err(format_error)?;
        for attribute in &element.attributes {
            self.serialize_template_attribute(&mut plan.html, attribute, is_component_element)?;
        }
        if lower_tag == "tr"
            && let Some(next_row_index) = self.virtual_thead_row_index.as_mut()
        {
            if !element_has_named_attribute(element, "aria-rowindex") {
                write!(plan.html, " aria-rowindex=\"{next_row_index}\"").map_err(format_error)?;
            }
            *next_row_index += 1;
        }
        write!(plan.html, ">").map_err(format_error)?;

        let previous_thead_row_index = self.virtual_thead_row_index;
        if lower_tag == "thead"
            && self
                .element_ancestors
                .last()
                .is_some_and(|parent| parent.contains_virtual_list)
        {
            self.virtual_thead_row_index = Some(1);
        }
        self.element_ancestors.push(ancestor);

        let children_steps_start = self.update_steps.len();
        if !is_void_html_element(&tag_name) {
            if let Some(list) = sole_list {
                let container = ListContainer {
                    variable: format!("this.#{field}"),
                    field: field.clone(),
                };
                self.emit_list_into_container(list, &container)?;
            } else {
                let mut child_index = 0usize;
                let mut follows_static_text = false;
                for child in &element.children {
                    let is_text = matches!(child, TemplateChild::Text(_));
                    // The HTML parser merges adjacent static text (for example
                    // around a `{/* comment */}`) into one node.
                    let merges = is_text && follows_static_text;
                    let child_path = {
                        let mut child_path = path.clone();
                        child_path.push(if merges { child_index - 1 } else { child_index });
                        child_path
                    };
                    if self.serialize_template_child(child, child_path, plan, element.span)? {
                        if !merges {
                            child_index += 1;
                        }
                        follows_static_text = is_text;
                    }
                }
            }
            write!(plan.html, "</{tag_name}>").map_err(format_error)?;
        }
        self.element_ancestors.pop();
        self.virtual_thead_row_index = previous_thead_row_index;

        if needs_hole {
            let field_reference = format!("this.#{field}");
            let mut follows_spread = false;
            self.element_has_spread = has_spread_attribute(element);
            self.element_form_method_implicit = form_method_is_implicit(element);
            // The template backend only takes HTML elements.
            self.foreign_attribute_owner = false;
            let is_select = !is_component_element && tag_name.eq_ignore_ascii_case("select");
            let mut select_value_steps = Vec::new();
            for (attribute_index, attribute) in element.attributes.iter().enumerate() {
                let steps_before = self.update_steps.len();
                if template_attribute_requires_hole(attribute)
                    || (follows_spread && !template_attribute_is_key(attribute))
                {
                    self.emit_attribute(
                        &field_reference,
                        &field_reference,
                        &field,
                        attribute,
                        &element.tag_name,
                        is_component_element,
                        follows_spread,
                        element.span,
                    )?;
                }
                if is_select
                    && matches!(attribute, TemplateAttribute::Named { name, .. } if name == "value")
                    && !element.attributes[attribute_index + 1..]
                        .iter()
                        .any(|later| matches!(later, TemplateAttribute::Spread { .. }))
                {
                    select_value_steps.extend(self.update_steps.drain(steps_before..));
                }
                if matches!(attribute, TemplateAttribute::Spread { .. }) {
                    follows_spread = true;
                }
            }
            self.push_select_value_steps(select_value_steps, children_steps_start);
        }
        Ok(())
    }

    fn serialize_template_list(
        &mut self,
        renderer: &ListRenderer,
        path: Vec<usize>,
        plan: &mut TemplatePlan,
    ) -> CompilerResult<()> {
        let index = self.next_node_index;
        let field = format!("node{index}");
        plan.html
            .push_str("<span style=\"display: contents\" data-naos-control=\"for\"></span>");
        plan.holes.push(TemplateHole { field, path });
        self.emit_list_control(renderer, ListMountTarget::TemplateSpanHole)?;
        Ok(())
    }

    fn serialize_template_attribute(
        &self,
        html: &mut String,
        attribute: &TemplateAttribute,
        is_component_element: bool,
    ) -> CompilerResult<()> {
        let TemplateAttribute::Named { name, value } = attribute else {
            return Ok(());
        };
        if name == "key" || template_attribute_requires_hole(attribute) {
            return Ok(());
        }
        let attribute_name = attribute_name_for_element(name, is_component_element);
        match value {
            AttributeValue::Boolean => {
                write!(html, " {attribute_name}").map_err(format_error)?;
            }
            AttributeValue::Static(value) => {
                write!(
                    html,
                    " {attribute_name}=\"{}\"",
                    escape_html_attribute(value)
                )
                .map_err(format_error)?;
            }
            AttributeValue::Expression(_)
            | AttributeValue::EventHandler(_)
            | AttributeValue::Element(_) => {}
        }
        Ok(())
    }

    fn serialize_template_child(
        &mut self,
        child: &TemplateChild,
        path: Vec<usize>,
        plan: &mut TemplatePlan,
        parent_span: Option<DiagnosticSpan>,
    ) -> CompilerResult<bool> {
        match child {
            TemplateChild::Element(element) => {
                self.serialize_template_element(element, path, plan)?;
                Ok(true)
            }
            TemplateChild::List(renderer) => {
                self.serialize_template_list(renderer, path, plan)?;
                Ok(true)
            }
            TemplateChild::Expression(expression) => {
                let trimmed = expression.trim();
                if trimmed.is_empty() {
                    return Ok(false);
                }
                validate_child_expression_with_metadata(trimmed, parent_span, self.metadata)?;
                let dependencies = self.dependencies_for_expression(trimmed);
                let lowered = self.lower_update_expr(trimmed);
                let text = self.child_text(&lowered);
                self.serialize_template_dynamic_text(path, plan, text, dependencies);
                Ok(true)
            }
            TemplateChild::Text(text) => {
                let Some(value) = jsx_text_literal(text) else {
                    return Ok(false);
                };
                self.next_text_index += 1;
                write!(plan.html, "{}", escape_html_text(&value)).map_err(format_error)?;
                Ok(true)
            }
        }
    }

    fn serialize_template_dynamic_text(
        &mut self,
        path: Vec<usize>,
        plan: &mut TemplatePlan,
        expression: String,
        dependencies: ReactiveDependencies,
    ) {
        let index = self.next_text_index;
        self.next_text_index += 1;
        let field = format!("text{index}");
        self.text_fields.push(field.clone());
        plan.html.push_str("<!--naos-hole-->");
        plan.holes.push(TemplateHole {
            field: field.clone(),
            path,
        });
        self.mark_field_read(&field);
        let line = format!("this.#{field}.data = {expression};");
        self.push_reorder_safe_update_line(line, dependencies, field);
    }

    fn push_inspect_steps(&mut self) {
        // inspect(...) lowers to dev-only console tracing sharing the
        // dependency-gated update path so a log fires on mount and whenever
        // one of the traced sources changes. Production builds omit it
        // completely so traced expressions and debug strings never ship.
        if self.mode == CompileMode::Production {
            return;
        }
        let inspects = self.module.inspects.clone();
        for inspect in inspects {
            let dependencies = self.dependencies_for_expression(&inspect.arguments);
            // Lower each inspect argument as a function call's arguments so
            // multiple comma-separated expressions parse cleanly in OXC.
            let lowered = self.lower_expr(&format!("__naosInspect({})", inspect.arguments), &[]);
            self.update_uses_self_alias |= lowered.uses_self_alias;
            let lowered_args = lowered
                .code
                .strip_prefix("__naosInspect(")
                .and_then(|s| s.strip_suffix(')'))
                .unwrap_or(&inspect.arguments)
                .to_owned();
            let debug_call = format!(
                "console.debug(\"[naos] <\" + this.localName + \"> inspect({})\", {lowered_args});",
                escape_js_string(&inspect.arguments),
            );
            let line = match self.mode {
                CompileMode::Development => debug_call,
                CompileMode::Auto => format!("if (import.meta.env?.DEV ?? true) {debug_call}"),
                CompileMode::Production => unreachable!(),
            };
            self.push_update_line(line, dependencies);
        }
    }

    /// The text of a JSX child expression: `null`, `undefined` and booleans
    /// render nothing, as in JSX and the DSD prerender (#320).
    fn child_text(&mut self, expression: &str) -> String {
        self.uses_child_text = true;
        format!("__naosChildText({expression})")
    }

    fn push_update_line(&mut self, line: String, dependencies: ReactiveDependencies) {
        self.push_update_lines(vec![line], dependencies);
    }

    fn push_reorder_safe_update_line(
        &mut self,
        line: String,
        dependencies: ReactiveDependencies,
        target_node: String,
    ) {
        if self.branch_guards.is_empty() && !self.element_has_spread {
            self.update_steps.push(UpdateStep::reorder_safe(
                vec![line],
                dependencies,
                target_node,
            ));
        } else {
            self.push_update_lines(vec![line], dependencies);
        }
    }

    fn push_update_lines(&mut self, lines: Vec<String>, dependencies: ReactiveDependencies) {
        let step = self.guarded_update_step(lines, dependencies);
        self.update_steps.push(step);
    }

    /// Wraps a step emitted inside a `<Show>`/`<Switch>` branch so it only
    /// runs while the branch is active: bindings such as `user().name` under
    /// `when={user()}` must not be evaluated while the guard is falsy. The
    /// step also depends on the guards, so it catches up when the branch
    /// becomes active.
    fn guarded_update_step(
        &self,
        lines: Vec<String>,
        dependencies: ReactiveDependencies,
    ) -> UpdateStep {
        if self.branch_guards.is_empty() {
            return UpdateStep::lines(lines, dependencies);
        }
        let condition = self
            .branch_guards
            .iter()
            .map(|(guard, _)| guard.as_str())
            .collect::<Vec<_>>()
            .join(" && ");
        let mut wrapped = Vec::with_capacity(lines.len() + 2);
        wrapped.push(format!("if ({condition}) {{"));
        wrapped.extend(lines.into_iter().map(|line| format!("  {line}")));
        wrapped.push("}".to_owned());
        UpdateStep::lines(wrapped, self.with_branch_guard_dependencies(dependencies))
    }

    /// Adds what the conditions of the enclosing branches depend on.
    fn with_branch_guard_dependencies(
        &self,
        dependencies: ReactiveDependencies,
    ) -> ReactiveDependencies {
        self.branch_guards
            .iter()
            .fold(dependencies, |merged, (_, guard_dependencies)| {
                merge_dependencies(merged, guard_dependencies)
            })
    }

    fn control_container(&self) -> ControlContainer {
        ControlContainer::new(self.svg_children, self.svg_text)
    }

    fn dependencies_for_expression(&self, expression: &str) -> ReactiveDependencies {
        expression_dependencies(
            expression,
            self.module,
            &self.dependency_cache,
            self.metadata,
        )
    }

    fn collect_element_refs(&mut self, element: &TemplateElement) -> CompilerResult<()> {
        for attribute in &element.attributes {
            let TemplateAttribute::Named { name, value } = attribute else {
                continue;
            };
            // A `<Show>` fallback.
            if let AttributeValue::Element(child_element) = value {
                self.collect_element_refs(child_element)?;
            }
            if name != "ref" {
                continue;
            }
            let AttributeValue::Expression(expression) = value else {
                return Err(unsupported_at(
                    "JSX `ref` must use a braced value.",
                    element.span,
                ));
            };
            let expression = expression.trim();
            if is_identifier(expression) {
                if binding_names(self.module)
                    .iter()
                    .any(|name| name == expression)
                {
                    return Err(unsupported_at(
                        format!(
                            "JSX ref variable `{expression}` conflicts with an existing component binding."
                        ),
                        element.span,
                    ));
                }
                if !self.element_ref_names.iter().any(|name| name == expression) {
                    self.element_ref_names.push(expression.to_owned());
                }
            } else if !is_ref_callback_expression(expression) {
                return Err(unsupported_at(
                    "JSX `ref` supports an identifier variable or arrow-function callback.",
                    element.span,
                ));
            }
        }

        for child in &element.children {
            match child {
                TemplateChild::Element(child_element) => {
                    self.collect_element_refs(child_element)?;
                }
                // Row callbacks are scoped to their keyed records.
                TemplateChild::List(renderer) => {
                    if let Some(list_ref) = renderer
                        .r#virtual
                        .as_ref()
                        .and_then(|config| config.r#ref.as_deref())
                        && is_identifier(list_ref)
                    {
                        self.element_ref_names.push(list_ref.to_owned());
                    }
                }
                TemplateChild::Expression(_) | TemplateChild::Text(_) => {}
            }
        }
        Ok(())
    }

    fn dependencies_for_expression_without_keyed_selectors(
        &self,
        expression: &str,
    ) -> ReactiveDependencies {
        expression_dependencies_without_keyed_selectors(
            expression,
            self.module,
            &self.dependency_cache,
            self.metadata,
        )
    }

    fn dependencies_for_list_renderer(
        &self,
        renderer: &ListRenderer,
        refs: &[RowRefBinding],
    ) -> ReactiveDependencies {
        let mut expressions = vec![renderer.each_expression.as_str()];
        if let TemplateListKind::ItemKeyed {
            key: TemplateListKey::Expression(key),
        } = &renderer.kind
        {
            expressions.push(key);
        }
        collect_template_expressions(&renderer.template, &mut expressions);

        let mut dependencies = BTreeSet::new();
        // Attributes have individual keyed-selector bindings. Refs run in the
        // post-reconciliation pass, so a selector used by a ref also gates the list.
        // So does a `<Show>`/`<Match>` condition: the bindings its branch
        // guards are only evaluated by a full row patch.
        let mut conditions = Vec::new();
        collect_control_flow_conditions(&renderer.template, &mut conditions);
        let sources = expressions
            .into_iter()
            .map(|expression| self.dependencies_for_expression_without_keyed_selectors(expression))
            .chain(
                refs.iter()
                    .map(|binding| self.dependencies_for_expression(&binding.raw_expression)),
            )
            .chain(
                conditions
                    .into_iter()
                    .map(|condition| self.dependencies_for_expression(condition)),
            );
        for source in sources {
            match source {
                ReactiveDependencies::Known(sources) => dependencies.extend(sources),
                ReactiveDependencies::Unknown => return ReactiveDependencies::Unknown,
            }
        }
        ReactiveDependencies::Known(dependencies)
    }

    fn uses_event_listeners(&self) -> bool {
        self.uses_static_listen || self.uses_list_event_listeners
    }

    fn form_model(&self) -> Option<crate::model::FormValueModel> {
        self.module
            .form_controls
            .first()
            .and_then(|form| form.model)
    }

    /// A disconnect/connect pair re-runs effects and lifecycle callbacks, aborts
    /// `host().signal` and in-flight handler signals, and re-initializes form
    /// enhancements and row refs. Without any of those, a `moveBefore()` can
    /// keep the element as it is.
    fn moves_without_lifecycle(&self) -> bool {
        self.module.effects.is_empty()
            && self.module.connected_callbacks.is_empty()
            && self.module.disconnected_callbacks.is_empty()
            && !self.module.uses_host_helpers
            && self.module.form_controls.is_empty()
            && self.row_ref_count == 0
            && self.virtual_lists.is_empty()
            && !template_handlers_may_use_signal(&self.module.template, self.metadata)
    }

    fn emit_runtime_imports(&self, code: &mut String, body: &str) -> CompilerResult<()> {
        let usage = self.lowering_usage.borrow();
        let mut kernel_helpers = vec![
            if self.module.form_controls.is_empty() {
                "createKernel as __naosCreateKernel"
            } else {
                "createFormKernel as __naosCreateFormKernel"
            },
            "elementBase as __naosElementBase",
            "setupLifecycle as __naosSetupLifecycle",
        ];
        if body.contains("[__naosKernel]") {
            kernel_helpers.push("K as __naosKernel");
        }
        if self.moves_without_lifecycle() {
            kernel_helpers.push("connectedMove as __naosConnectedMove");
        }
        if self.module.options.define {
            kernel_helpers.push("defineComponent as __naosDefineComponent");
        }
        if let Some(model) = self.form_model() {
            kernel_helpers.push("defineFormModel as __naosDefineFormModel");
            kernel_helpers.push(form_model_helper(model).0);
        } else if !self.module.form_controls.is_empty() {
            kernel_helpers.push("defineForm as __naosDefineForm");
        }
        if !self.module.props.is_empty() {
            kernel_helpers.push("defineProps as __naosDefineProps");
            kernel_helpers.push("propsSpec as __naosPropsSpec");
            for (kind, helper) in [
                (PropKind::String, "stringProp as __naosStringProp"),
                (PropKind::Boolean, "booleanProp as __naosBooleanProp"),
                (PropKind::Number, "numberProp as __naosNumberProp"),
                (PropKind::Rich, "richProp as __naosRichProp"),
            ] {
                if self.module.props.iter().any(|prop| prop.kind == kind) {
                    kernel_helpers.push(helper);
                }
            }
        }
        if self.module.connected_callbacks.len() > 1 || self.module.disconnected_callbacks.len() > 1
        {
            kernel_helpers.push("runCallback as __naosRunCallback");
        }
        let mut uses_mark_state_dirty = false;
        let mut uses_mark_state_keyed_dirty = false;
        for &state_idx in &usage.states_set {
            let state_name = &self.module.states[state_idx].local_name;
            let has_selector = self
                .module
                .keyed_selectors
                .iter()
                .any(|s| s.source_name == *state_name);
            if has_selector {
                uses_mark_state_keyed_dirty = true;
            } else {
                uses_mark_state_dirty = true;
            }
        }
        if uses_mark_state_dirty {
            kernel_helpers.push("markStateDirty as __naosMarkStateDirty");
        }
        if uses_mark_state_keyed_dirty {
            kernel_helpers.push("markStateKeyedDirty as __naosMarkStateKeyedDirty");
        }
        if !usage.states_escaped.is_empty() {
            kernel_helpers.push("makeStateAccessor as __naosMakeStateAccessor");
        }
        if usage.computeds_called.iter().any(|&idx| idx >= 31) {
            kernel_helpers.push("computedGet as __naosComputedGet");
        }
        if !usage.events_emitted.is_empty() {
            kernel_helpers.push("dispatchEmitter as __naosDispatchEmitter");
        }
        if !usage.events_escaped.is_empty() {
            kernel_helpers.push("emitter as __naosEmitter");
        }
        if usage.uses_host_call || usage.uses_host_escaped {
            kernel_helpers.push("hostApi as __naosHostApi");
        }
        if self.module.clx_local.is_some()
            && (!self.module.module_statements.is_empty() || usage.uses_clx)
        {
            kernel_helpers.push("clx as __naosClx");
        }
        if !self.module.effects.is_empty() {
            kernel_helpers.push("runEffect as __naosRunEffect");
        }
        if self.uses_event_listeners() {
            kernel_helpers.push("listen as __naosListen");
        }
        if self.uses_pooled_event_listeners {
            kernel_helpers.push("listenPooled as __naosListenPooled");
        }
        if self.uses_delegated_rows {
            kernel_helpers.push("delegateRows as __naosDelegateRows");
            kernel_helpers.push("ROW as __naosRow");
        }
        if self.row_ref_count > 0 {
            kernel_helpers.push("createRowRef as __naosCreateRowRef");
        }
        if self.uses_list_jumps {
            kernel_helpers.push("requestListJump as __naosRequestListJump");
            kernel_helpers.push("runListJump as __naosRunListJump");
        }
        if self.uses_reconcile_keyed_list {
            kernel_helpers.push("reconcileKeyedList as __naosReconcileKeyedList");
        }
        if self.uses_reconcile_keyed_list_pooled {
            kernel_helpers.push("reconcileKeyedListPooled as __naosReconcileKeyedListPooled");
            kernel_helpers.push("clearKeyedPool as __naosClearKeyedPool");
        }
        if self.uses_list_reconciliation {
            kernel_helpers.push("reconcileKeyedNodes as __naosReconcileKeyedNodes");
        }
        if self.mode != CompileMode::Production
            && self
                .virtual_lists
                .iter()
                .any(|spec| !spec.numbers.is_empty())
        {
            kernel_helpers.push("checkVirtualNumbers as __naosCheckVirtualNumbers");
        }
        if self.mode != CompileMode::Production
            && self
                .virtual_lists
                .iter()
                .any(VirtualListSpec::is_horizontal)
        {
            kernel_helpers.push("checkHorizontalList as __naosCheckHorizontalList");
        }
        if self
            .virtual_lists
            .iter()
            .any(|spec| spec.is_horizontal() && spec.config.r#ref.is_some())
        {
            kernel_helpers.push("horizontalScrollOffset as __naosHorizontalScrollOffset");
        }
        if self.uses_duplicate_key_warning {
            kernel_helpers.push("warnDuplicateKey as __naosWarnDuplicateKey");
        }
        if !self.list_keyed_registrations.is_empty() {
            kernel_helpers.push("registerKeyedList as __naosRegisterKeyedList");
        }
        if self.uses_set_child_attr {
            kernel_helpers.push("setChildAttr as __naosSetChildAttr");
        }
        if self.uses_set_child_prop {
            kernel_helpers.push("setChildProp as __naosSetChildProp");
        }
        if self.uses_child_text {
            kernel_helpers.push("childText as __naosChildText");
        }
        if self.uses_spread_attributes {
            kernel_helpers.push("applySpreadAttributes as __naosApplySpreadAttributes");
        }
        if self.uses_style_objects {
            kernel_helpers.push("applyStyleValue as __naosApplyStyleValue");
        }
        if self.uses_style_props {
            kernel_helpers.push("setStyleProp as __naosSetStyleProp");
        }
        if !self.form_enhancement_lines.is_empty() {
            kernel_helpers.push("registerFormEnhancement as __naosRegisterFormEnhancement");
        }
        if self.template_plan.is_some() || !self.static_templates.is_empty() {
            kernel_helpers.push("createTemplate as __naosCreateTemplate");
        }
        if !self.module.options.styles.is_empty() {
            kernel_helpers.push("lazySheet as __naosLazySheet");
        }
        if !self.virtual_lists.is_empty() {
            kernel_helpers.push("markStructuralDirty as __naosMarkStructuralDirty");
            kernel_helpers.push("scheduleFlush as __naosScheduleFlush");
        }
        // The body is emitted first, so it says which of these it calls.
        kernel_helpers.extend(WRITE_HELPERS.iter().filter_map(|helper| {
            let (_, local) = helper.split_once(" as ")?;
            body.contains(&format!("{local}(")).then_some(*helper)
        }));
        // The generated code hands this one to `__naosHydrationNodes()`.
        if body.contains(", __naosHydrationChildText)") {
            kernel_helpers.push("hydrationChildText as __naosHydrationChildText");
        }
        writeln!(
            code,
            "import {{ {} }} from \"@naos-ui/runtime/internal\";",
            kernel_helpers.join(", ")
        )
        .map_err(format_error)?;
        if self.uses_motion_flip {
            writeln!(
                code,
                "import {{ flipMovedElements as __naosFlipMovedElements }} from \"@naos-ui/motion\";"
            )
            .map_err(format_error)?;
        }
        if !self.virtual_lists.is_empty() {
            let mut virtual_imports = Vec::new();
            let uses_container = self.virtual_lists.iter().any(|spec| {
                !spec.uses_scaled_driver()
                    && spec.config.scroller != TemplateListVirtualScroller::Window
            });
            let uses_scaled_container = self
                .virtual_lists
                .iter()
                .any(VirtualListSpec::uses_scaled_driver);
            let uses_window = self
                .virtual_lists
                .iter()
                .any(|spec| spec.config.scroller == TemplateListVirtualScroller::Window);
            let uses_horizontal = self
                .virtual_lists
                .iter()
                .any(VirtualListSpec::is_horizontal);
            let uses_vertical = self.virtual_lists.iter().any(|spec| !spec.is_horizontal());
            let uses_fixed = self
                .virtual_lists
                .iter()
                .any(|spec| matches!(spec.config.layout, TemplateListVirtualLayout::Fixed(_)));
            let uses_measured = self
                .virtual_lists
                .iter()
                .any(|spec| matches!(spec.config.layout, TemplateListVirtualLayout::Measured(_)));

            if uses_container {
                virtual_imports.push("containerDriver as __naosVirtualContainerDriver");
            }
            if uses_fixed {
                virtual_imports.push("fixedLayout as __naosVirtualFixedLayout");
            }
            if uses_measured {
                virtual_imports.push("measuredLayout as __naosVirtualMeasuredLayout");
            }
            virtual_imports.push("resolveFocusedChild as __naosVirtualResolveFocusedChild");
            if uses_scaled_container {
                virtual_imports.push("scaledContainerDriver as __naosVirtualScaledContainerDriver");
            }
            virtual_imports.push("syncItems as __naosVirtualSyncItems");
            if uses_horizontal {
                virtual_imports.push("syncHorizontalSpacer as __naosVirtualSyncHorizontalSpacer");
            }
            if uses_vertical {
                virtual_imports.push("syncSpacer as __naosVirtualSyncSpacer");
            }
            virtual_imports.push("watchPinnedFocusOut as __naosVirtualWatchPinnedFocusOut");
            if uses_window {
                virtual_imports.push("windowDriver as __naosVirtualWindowDriver");
            }
            writeln!(
                code,
                "import {{ {} }} from \"@naos-ui/virtual\";",
                virtual_imports.join(", ")
            )
            .map_err(format_error)?;
        }
        for runtime_import in &self.module.runtime_imports {
            writeln!(code, "{}", runtime_import.source).map_err(format_error)?;
        }
        if self.uses_motion_flip
            || !self.virtual_lists.is_empty()
            || !self.module.runtime_imports.is_empty()
        {
            writeln!(code).map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_kernel_spec(&self, code: &mut String) -> CompilerResult<()> {
        let props = &self.module.props;
        if props.is_empty() {
            writeln!(code, "const __naosComponentSpec = {{").map_err(format_error)?;
        } else {
            writeln!(code, "const __naosComponentSpec = __naosPropsSpec({{")
                .map_err(format_error)?;
        }
        if !self.module.options.shadow {
            writeln!(code, "  shadow: false,").map_err(format_error)?;
        }
        if self.module.options.delegates_focus {
            writeln!(code, "  delegatesFocus: true,").map_err(format_error)?;
        }
        writeln!(code, "  bitmask: true,").map_err(format_error)?;
        // An `auto` build decides in the bundler; development builds report
        // the mismatch instead.
        match self.mode {
            CompileMode::Development => {}
            CompileMode::Production => {
                writeln!(code, "  remount: true,").map_err(format_error)?;
            }
            CompileMode::Auto => {
                writeln!(code, "  remount: !(import.meta.env?.DEV ?? true),")
                    .map_err(format_error)?;
            }
        }
        if !self.module.options.styles.is_empty() {
            writeln!(code, "  styles: __naosComponentStyles,").map_err(format_error)?;
        }
        if props.is_empty() {
            writeln!(code, "}};\n").map_err(format_error)?;
            return Ok(());
        }
        writeln!(code, "  defaults: {{").map_err(format_error)?;
        for prop in props {
            writeln!(
                code,
                "    {}: {},",
                prop.local_name,
                default_value_for_prop(prop)
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }},").map_err(format_error)?;
        let kinds = props
            .iter()
            .map(|prop| {
                let kind = match prop.kind {
                    PropKind::String => "__naosStringProp",
                    PropKind::Boolean => "__naosBooleanProp",
                    PropKind::Number => "__naosNumberProp",
                    PropKind::Rich => "__naosRichProp",
                };
                let default = default_value_for_prop(prop);
                if matches!(prop.kind, PropKind::String | PropKind::Number)
                    && !is_literal_default(&default)
                {
                    // An attribute that restores the default evaluates it anew.
                    format!("() => {kind}(() => ({default}))")
                } else {
                    kind.to_owned()
                }
            })
            .collect::<Vec<_>>()
            .join(", ");
        write!(code, "}}, [{kinds}]").map_err(format_error)?;
        let details = props
            .iter()
            .filter_map(|prop| self.prop_details(prop))
            .collect::<Vec<_>>();
        if !details.is_empty() {
            writeln!(code, ", {{").map_err(format_error)?;
            for detail in details {
                writeln!(code, "  {detail},").map_err(format_error)?;
            }
            write!(code, "}}").map_err(format_error)?;
        }
        writeln!(code, ");\n").map_err(format_error)?;
        Ok(())
    }

    /// What `propsSpec()` cannot derive from a prop's name, kind and default.
    fn prop_details(&self, prop: &PropDefinition) -> Option<String> {
        let mut details = Vec::new();
        if prop.prop_name != prop.local_name {
            details.push(format!("name: \"{}\"", escape_js_string(&prop.prop_name)));
        }
        if prop.attribute_name != default_attribute_name(&prop.local_name) {
            details.push(format!(
                "attribute: \"{}\"",
                escape_js_string(&prop.attribute_name)
            ));
        }
        if prop.reflect {
            details.push("reflect: true".to_owned());
        }
        let c_mask = self.computed_invalidation_mask(&prop.local_name);
        if !self.module.computed.is_empty() && c_mask != 0 {
            details.push(format!("cMask: {c_mask}"));
        }
        (!details.is_empty()).then(|| format!("{}: {{ {} }}", prop.local_name, details.join(", ")))
    }

    fn emit_style_imports(&self, code: &mut String) -> CompilerResult<()> {
        for style_import in &self.module.style_imports {
            writeln!(
                code,
                "import {} from \"{}\";",
                style_import.local_name,
                escape_js_string(&style_import.source)
            )
            .map_err(format_error)?;
        }
        if !self.module.style_imports.is_empty() {
            writeln!(code).map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_fields(&self, code: &mut String) -> CompilerResult<()> {
        let usage = self.lowering_usage.borrow();
        if !self.element_ref_names.is_empty() {
            writeln!(code, "  #refs = {{}};").map_err(format_error)?;
        }
        if self.module.form_disabled_prop().is_some() {
            writeln!(code, "  #formDisabled = false;").map_err(format_error)?;
        }
        if !self.module.props.is_empty() {
            write!(code, "  #props = {{ ...__naosComponentSpec.defaults").map_err(format_error)?;
            // Every instance evaluates its own arrays, objects, calls and
            // module state.
            for prop in &self.module.props {
                let default = default_value_for_prop(prop);
                if !is_literal_default(&default) {
                    write!(code, ", {}: {default}", prop.local_name).map_err(format_error)?;
                }
            }
            writeln!(code, " }};").map_err(format_error)?;
        }
        for index in 0..self.module.states.len() {
            writeln!(code, "  #s{index};").map_err(format_error)?;
        }
        for &index in &usage.states_escaped {
            writeln!(code, "  #aS{index};").map_err(format_error)?;
        }
        for &index in &usage.computeds_called {
            if index < 31 {
                writeln!(code, "  #cv{index};").map_err(format_error)?;
            }
        }
        for &index in &usage.computeds_escaped {
            writeln!(code, "  #aC{index};").map_err(format_error)?;
        }
        for &index in &usage.events_escaped {
            writeln!(code, "  #aE{index};").map_err(format_error)?;
        }
        for &index in &usage.selectors_escaped {
            writeln!(code, "  #aK{index};").map_err(format_error)?;
        }
        if usage.uses_host_call || usage.uses_host_escaped {
            writeln!(code, "  #h;").map_err(format_error)?;
        }
        for field in self
            .node_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            writeln!(code, "  #{field};").map_err(format_error)?;
        }
        for field in &self.list_record_fields {
            writeln!(code, "  #{field} = new Map();").map_err(format_error)?;
        }
        for field in &self.list_array_fields {
            writeln!(code, "  #{field} = [];").map_err(format_error)?;
        }
        for field in &self.list_order_fields {
            writeln!(code, "  #{field} = [];").map_err(format_error)?;
        }
        for field in &self.list_duplicate_fields {
            writeln!(code, "  #{field};").map_err(format_error)?;
        }
        for spec in &self.keep_alive_lists {
            writeln!(code, "  #{}Pool = new Map();", spec.field).map_err(format_error)?;
        }
        for spec in &self.virtual_lists {
            let field = &spec.field;
            writeln!(code, "  #{field}Virtual;").map_err(format_error)?;
            if !spec.numbers.is_empty() {
                writeln!(code, "  #{field}Numbers;").map_err(format_error)?;
            }
            writeln!(code, "  #{field}Spacers = [];").map_err(format_error)?;
            writeln!(code, "  #{field}SpacerCount = 0;").map_err(format_error)?;
            writeln!(code, "  #{field}Items = [];").map_err(format_error)?;
            writeln!(code, "  #{field}FocusCleanup;").map_err(format_error)?;
            writeln!(code, "  #{field}FocusPinnedNode;").map_err(format_error)?;
            if spec.config.r#ref.is_some() {
                writeln!(code, "  #{field}Jump;").map_err(format_error)?;
            }
            if spec.config.on_range_change.is_some() {
                writeln!(code, "  #{field}RangeStart = -1;").map_err(format_error)?;
                writeln!(code, "  #{field}RangeEnd = -1;").map_err(format_error)?;
                writeln!(code, "  #{field}RangeCount = -1;").map_err(format_error)?;
            }
        }
        for field in &self.spread_fields {
            writeln!(code, "  #{field} = __naosSpreadCache();").map_err(format_error)?;
        }
        for field in &self.style_cache_fields {
            writeln!(code, "  #{field} = {{ styles: new Set(), raw: false }};")
                .map_err(format_error)?;
        }
        for field in &self.style_value_fields {
            writeln!(code, "  #{field} = null;").map_err(format_error)?;
        }
        for field in self
            .text_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            writeln!(code, "  #{field};").map_err(format_error)?;
        }
        for (field, initial) in &self.control_state_fields {
            writeln!(code, "  #{field} = {initial};").map_err(format_error)?;
        }
        Ok(())
    }

    /// One kernel spec per class. The runtime calls its methods with the
    /// element as `this`; inside the class body they reach private members, so
    /// constructing an element allocates no spec copy and no closures.
    fn emit_static_kernel_spec(&self, code: &mut String) -> CompilerResult<()> {
        let (open, close) = match self.form_model() {
            Some(model) => (
                "__naosDefineFormModel(this, {",
                format!("}}, {})", form_model_helper(model).1),
            ),
            None if self.module.form_controls.is_empty() => ("{", "}".to_owned()),
            None => ("__naosDefineForm(this, {", "})".to_owned()),
        };
        writeln!(code, "  static #kernelSpec = {open}").map_err(format_error)?;
        writeln!(code, "    ...__naosComponentSpec,").map_err(format_error)?;
        self.emit_state_initializer(code)?;
        self.emit_mount(code)?;
        self.emit_hydrate(code)?;
        self.emit_wire(code)?;
        self.emit_form_enhancements(code)?;
        self.emit_form_spec(code)?;
        self.emit_connected_method(code)?;
        self.emit_disconnected_method(code)?;
        self.emit_effects(code)?;
        self.emit_update(code)?;
        writeln!(code, "  {close};").map_err(format_error)?;
        Ok(())
    }

    fn emit_constructor(&self, code: &mut String) -> CompilerResult<()> {
        self.emit_static_kernel_spec(code)?;
        writeln!(code, "  constructor() {{").map_err(format_error)?;
        writeln!(code, "    super();").map_err(format_error)?;
        // The kernel shares the element's own prop record; state lives directly
        // in private `#s*` fields without a `#state` object allocation.
        writeln!(
            code,
            "    {}{}(this, {}.#kernelSpec{});",
            if self.list_keyed_registrations.is_empty() {
                ""
            } else {
                "const kernel = "
            },
            if self.module.form_controls.is_empty() {
                "__naosCreateKernel"
            } else {
                "__naosCreateFormKernel"
            },
            self.module.class_name,
            if self.module.props.is_empty() {
                ""
            } else {
                ", this.#props"
            }
        )
        .map_err(format_error)?;
        for registration in &self.list_keyed_registrations {
            writeln!(code, "    {registration}").map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_connected_method(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.connected_callbacks.is_empty() && self.virtual_lists.is_empty() {
            return Ok(());
        }
        writeln!(code, "    connected() {{").map_err(format_error)?;
        for spec in &self.virtual_lists {
            let field = &spec.field;
            let layout_expr = match &spec.config.layout {
                TemplateListVirtualLayout::Fixed(size) => {
                    format!("__naosVirtualFixedLayout({})", size.source())
                }
                TemplateListVirtualLayout::Measured(estimate) => {
                    format!("__naosVirtualMeasuredLayout({})", estimate.source())
                }
            };
            let overscan_part = spec
                .config
                .overscan
                .as_ref()
                .map_or_else(String::new, |overscan| {
                    format!(" overscan: {},", overscan.source())
                });
            let anchor_part = match spec.config.anchor {
                TemplateListVirtualAnchor::Start => "",
                TemplateListVirtualAnchor::End => " anchor: \"end\",",
            };
            let axis_part = if spec.is_horizontal() {
                " axis: \"horizontal\","
            } else {
                ""
            };
            let driver_fn = if spec.uses_scaled_driver() {
                "__naosVirtualScaledContainerDriver"
            } else {
                "__naosVirtualContainerDriver"
            };
            let max_size_part = match &spec.config.scaled {
                Some(TemplateListVirtualScaled::MaxSize(max)) => {
                    format!(" maxScrollSize: {},", max.source())
                }
                _ => String::new(),
            };
            let vlist_bit = self.source_bit_arg(&format!("#vlist:{field}"));
            if !spec.numbers.is_empty() {
                writeln!(
                    code,
                    "      this.#{field}Numbers ??= {}();",
                    spec.numbers_function()
                )
                .map_err(format_error)?;
                let check =
                    format!("__naosCheckVirtualNumbers(this.localName, this.#{field}Numbers);");
                if let Some(check) = development_line(self.mode, &check) {
                    writeln!(code, "      {check}").map_err(format_error)?;
                }
            }
            writeln!(code, "      this.#{field}Virtual?.destroy();").map_err(format_error)?;
            match spec.config.scroller {
                TemplateListVirtualScroller::Window => {
                    writeln!(
                        code,
                        "      this.#{field}Virtual = __naosVirtualWindowDriver(this.#{field}, {{ layout: {layout_expr},{overscan_part}{anchor_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], {vlist_bit}); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
                TemplateListVirtualScroller::Parent => {
                    writeln!(
                        code,
                        "      this.#{field}Virtual = {driver_fn}(this.#{field}, {{ layout: {layout_expr}, scroller: \"parent\",{axis_part}{overscan_part}{anchor_part}{max_size_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], {vlist_bit}); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
                TemplateListVirtualScroller::SelfContainer => {
                    writeln!(
                        code,
                        "      this.#{field}Virtual = {driver_fn}(this.#{field}, {{ layout: {layout_expr}, scroller: \"self\",{axis_part}{overscan_part}{anchor_part}{max_size_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], {vlist_bit}); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
            }
        }
        self.emit_lifecycle_callback_lines(code, &self.module.connected_callbacks)?;
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    fn emit_disconnected_method(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.disconnected_callbacks.is_empty()
            && self.keep_alive_lists.is_empty()
            && !self.uses_list_jumps
        {
            return Ok(());
        }
        writeln!(code, "    disconnected() {{").map_err(format_error)?;
        for spec in &self.virtual_lists {
            if spec.config.r#ref.is_some() {
                writeln!(code, "      this.#{}Jump = undefined;", spec.field)
                    .map_err(format_error)?;
            }
        }
        for spec in &self.keep_alive_lists {
            if spec.dispose_lines.is_empty() {
                writeln!(
                    code,
                    "      __naosClearKeyedPool(this.#{}Pool);",
                    spec.field
                )
                .map_err(format_error)?;
            } else {
                writeln!(
                    code,
                    "      __naosClearKeyedPool(this.#{}Pool, ({}) => {{ {} }});",
                    spec.field,
                    spec.stale_record_variable,
                    spec.dispose_lines.join(" ")
                )
                .map_err(format_error)?;
            }
        }
        self.emit_lifecycle_callback_lines(code, &self.module.disconnected_callbacks)?;
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    fn emit_lifecycle_callback_lines(
        &self,
        code: &mut String,
        callbacks: &[crate::model::LifecycleCallbackDefinition],
    ) -> CompilerResult<()> {
        if callbacks.is_empty() {
            return Ok(());
        }
        let isolate = callbacks.len() > 1;
        for callback in callbacks {
            let (lowered, snapshots, uses_self) = self.lower_callback_body(&callback.callback, &[]);
            let invoke = if snapshots.is_empty() && !uses_self {
                format!("({lowered})()")
            } else {
                let mut parts = Vec::new();
                if uses_self {
                    parts.push("const __naosSelf = this;".to_owned());
                }
                parts.extend(snapshots);
                parts.push(format!("({lowered})();"));
                format!("(() => {{ {} }})()", parts.join(" "))
            };
            if isolate {
                writeln!(
                    code,
                    "      __naosRunCallback(this[__naosKernel], () => {invoke});"
                )
                .map_err(format_error)?;
            } else {
                writeln!(code, "      {invoke};").map_err(format_error)?;
            }
        }
        Ok(())
    }

    fn emit_state_initializer(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.states.is_empty() {
            return Ok(());
        }
        let lowered: Vec<LoweredCode> = self
            .module
            .states
            .iter()
            .map(|state| self.lower_expr(&state.initial_value, &[]))
            .collect();
        writeln!(code, "    initState() {{").map_err(format_error)?;
        if lowered.iter().any(|item| item.uses_self_alias) {
            writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
        }
        for (index, item) in lowered.iter().enumerate() {
            writeln!(code, "      this.#s{index} = {};", item.code).map_err(format_error)?;
        }
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    /// The parts of `formControl()` that differ between components. The
    /// runtime's `defineForm()` holds everything around them. A method that
    /// returns an authored callback evaluates its prop snapshots per call.
    fn emit_form_spec(&self, code: &mut String) -> CompilerResult<()> {
        let Some(form_control) = self.module.form_controls.first() else {
            return Ok(());
        };
        let value = self.lower_expr(&form_control.value_expression, &[]);
        let state = form_control
            .state_expression
            .as_deref()
            .map(|state| self.lower_expr(state, &[]));
        writeln!(
            code,
            "    formValue(__naosInternals, {}) {{",
            self.dirty_params()
        )
        .map_err(format_error)?;
        if value.uses_self_alias || state.as_ref().is_some_and(|item| item.uses_self_alias) {
            writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
        }
        let mut dependencies = self.dependencies_for_expression(&form_control.value_expression);
        if let Some(state) = &form_control.state_expression {
            dependencies =
                merge_dependencies(dependencies, &self.dependencies_for_expression(state));
        }
        let guard = self
            .dirty_guard_expr(&dependencies)
            .map_or_else(String::new, |guard| format!("if ({guard}) "));
        let arguments = match &state {
            Some(state) => format!("{}, {}", value.code, state.code),
            None => value.code,
        };
        writeln!(
            code,
            "      {guard}__naosInternals.setFormValue({arguments});"
        )
        .map_err(format_error)?;
        writeln!(code, "    }},").map_err(format_error)?;
        // Validation runs with every update, so it calls the authored function
        // itself instead of handing out a new one each time.
        let internals = "__naosInternals";
        for (name, parameter, callback) in [
            ("validate", internals, &form_control.validate_callback),
            (
                "afterValidate",
                internals,
                &form_control.after_validate_callback,
            ),
            ("reset", "", &form_control.reset_callback),
            ("restore", "", &form_control.restore_callback),
        ] {
            let Some(callback) = callback else {
                continue;
            };
            let (lowered, snapshots, uses_self) = self.lower_callback_body(callback, &[]);
            writeln!(code, "    {name}({parameter}) {{").map_err(format_error)?;
            if uses_self {
                writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
            }
            for snapshot in snapshots {
                writeln!(code, "      {snapshot}").map_err(format_error)?;
            }
            let call = if parameter.is_empty() {
                String::new()
            } else {
                format!("({parameter})")
            };
            writeln!(code, "      return ({lowered}){call};").map_err(format_error)?;
            writeln!(code, "    }},").map_err(format_error)?;
        }
        if self.module.form_disabled_prop().is_some() {
            writeln!(
                code,
                "    formDisabled(disabled) {{ this.#formDisabled = disabled; }},"
            )
            .map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_mount(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "    mount(__naosInstance) {{").map_err(format_error)?;
        if let Some(plan) = &self.template_plan {
            writeln!(
                code,
                "      const fragment = __naosGetTemplate().content.cloneNode(true);"
            )
            .map_err(format_error)?;
            let mut root_walk = TemplateWalkNode::default();
            for hole in &plan.holes {
                if self.is_elided(&hole.field) {
                    continue;
                }
                let mut cursor = &mut root_walk;
                for &index in &hole.path {
                    cursor = cursor.children.entry(index).or_default();
                }
                cursor.fields.push(hole.field.clone());
            }
            let mut walk_lines = Vec::new();
            let mut next_var = 0usize;
            emit_template_walk_node(&root_walk, "fragment", &mut next_var, &mut walk_lines);
            for line in walk_lines {
                writeln!(code, "      {line}").map_err(format_error)?;
            }
            self.emit_mount_ops(code)?;
            writeln!(code, "      __naosInstance.root.append(fragment);").map_err(format_error)?;
        } else {
            self.emit_mount_ops(code)?;
        }
        if !self.lazy_branches.is_empty() {
            // Also after a hydration that failed.
            let line = LazyBranch::built_line(&self.lazy_branches, false);
            writeln!(code, "      {line}").map_err(format_error)?;
        }
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    fn emit_mount_ops(&self, code: &mut String) -> CompilerResult<()> {
        for statement in dom_build_lines(&self.mount_ops, |field| self.is_elided(field)) {
            for line in statement.lines() {
                writeln!(code, "      {line}").map_err(format_error)?;
            }
        }
        Ok(())
    }

    /// Resolves the prerendered nodes in a single pass over the shadow root
    /// (#452). `hydrationNodes()` documents the names.
    fn emit_hydrate(&self, code: &mut String) -> CompilerResult<()> {
        let mut fields = Vec::new();
        let mut names = Vec::new();
        // Nodes found through another node of this component.
        let mut derived = Vec::new();
        for field in self
            .node_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            if let Some((_, target)) = self.node_aliases.iter().find(|(alias, _)| alias == field) {
                derived.push(format!("this.#{field} = this.#{target};"));
            } else {
                fields.push(format!("this.#{field}"));
                names.push(field.strip_prefix("node").unwrap_or(field).to_owned());
            }
        }
        for field in self
            .text_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            fields.push(format!("this.#{field}"));
            let parent = self
                .parent_text_fields
                .iter()
                .find(|(text_field, _)| text_field == field)
                .map(|(_, parent)| {
                    self.node_aliases
                        .iter()
                        .find(|(alias, _)| alias == parent)
                        .map_or(parent, |(_, target)| target)
                })
                .and_then(|parent| {
                    let parent = format!("this.#{parent}");
                    fields.iter().position(|field| *field == parent)
                });
            names.push(parent.map_or_else(|| field.clone(), |index| format!(">{index}")));
        }
        if fields.is_empty() && derived.is_empty() {
            return Ok(());
        }
        writeln!(code, "    hydrate(__naosInstance) {{").map_err(format_error)?;
        if !fields.is_empty() {
            writeln!(
                code,
                "      [{}] = __naosHydrationNodes(__naosInstance.root, \"{}\"{});",
                fields.join(", "),
                names.join(" "),
                if names.iter().any(|name| name.starts_with('>')) {
                    ", __naosHydrationChildText"
                } else {
                    ""
                }
            )
            .map_err(format_error)?;
        }
        for line in derived {
            writeln!(code, "      {line}").map_err(format_error)?;
        }
        for (field, literal) in &self.static_text_fields {
            if self.is_elided(field) {
                continue;
            }
            writeln!(
                code,
                "      if (this.#{field}.data !== {literal}) this.#{field}.data = {literal};"
            )
            .map_err(format_error)?;
        }
        if !self.lazy_branches.is_empty() {
            // Prerendered HTML holds every branch, also the closed ones.
            let line = LazyBranch::built_line(&self.lazy_branches, true);
            writeln!(code, "      {line}").map_err(format_error)?;
        }
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    /// One method per branch that builds its content, and one that attaches
    /// the listeners, for content that was built or prerendered.
    fn emit_lazy_branches(&self, code: &mut String) -> CompilerResult<()> {
        for branch in &self.lazy_branches {
            let name = branch.method_name();
            let mut lines =
                branch_build_lines(&branch.ops, &branch.variable, "__naosContent", |field| {
                    self.is_elided(field)
                });
            // While the build can still fail, the branch isn't active. Otherwise
            // updates would bind the nodes that the next try replaces.
            let BranchState {
                field,
                active,
                none,
            } = &branch.state;
            lines.insert(0, format!("this.#{field} = {none};"));
            lines.extend(branch.wire_line());
            lines.push(LazyBranch::built_line(std::slice::from_ref(branch), true));
            lines.push(format!("this.#{field} = {active};"));
            lines.push("return __naosContent;".to_owned());
            writeln!(code, "  #build{name}() {{").map_err(format_error)?;
            for line in lines.iter().flat_map(|line| line.lines()) {
                writeln!(code, "    {line}").map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
            if !branch.listener_lines.is_empty() {
                writeln!(code, "  #wire{name}() {{").map_err(format_error)?;
                for line in &branch.listener_lines {
                    writeln!(code, "    {line}").map_err(format_error)?;
                }
                writeln!(code, "  }}").map_err(format_error)?;
            }
        }
        Ok(())
    }

    /// Refs and listeners need the nodes of either `mount()` or `hydrate()`.
    fn emit_wire(&self, code: &mut String) -> CompilerResult<()> {
        // The branches that are there already, because they were prerendered.
        let branches = self.lazy_branches.iter().filter_map(|branch| {
            let built = LazyBranch::built_field(&branch.field);
            Some(format!("if (this.#{built}) {}", branch.wire_line()?))
        });
        let branches = branches.collect::<Vec<_>>();
        if self.ref_lines.is_empty() && self.listener_lines.is_empty() && branches.is_empty() {
            return Ok(());
        }
        writeln!(code, "    wire() {{").map_err(format_error)?;
        if self.ref_uses_self_alias {
            writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
        }
        let own = self.ref_lines.iter().chain(&self.listener_lines);
        for line in own.chain(&branches) {
            writeln!(code, "      {line}").map_err(format_error)?;
        }
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    fn emit_form_enhancements(&self, code: &mut String) -> CompilerResult<()> {
        if !self.form_enhancement_lines.is_empty() {
            writeln!(code, "    initFormActions() {{").map_err(format_error)?;
            if self.form_action_uses_self_alias {
                writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
            }
            for line in &self.form_enhancement_lines {
                writeln!(code, "      {line}").map_err(format_error)?;
            }
            writeln!(code, "    }},").map_err(format_error)?;
        }
        Ok(())
    }

    /// Emits lean private reactive methods (`#setS*`, `#updateS*`, `#accS*`,
    /// `#c*`, `#accC*`, `#emit*`, `#accE*`, `#k*`, `#accK*`, `#host`, `#hostFn`)
    /// only for bindings actually referenced by lowered code (#531).
    fn emit_bindings(&self, code: &mut String) -> CompilerResult<()> {
        let usage = self.lowering_usage.borrow();

        for &index in &usage.states_set {
            let state = &self.module.states[index];
            let bit_arg = self.source_bit_arg(&state.local_name);
            let c_mask = self.computed_invalidation_mask(&state.local_name);
            let selectors: Vec<String> = self
                .module
                .keyed_selectors
                .iter()
                .filter(|s| s.source_name == state.local_name)
                .map(|s| format!("\"{}\"", escape_js_string(&s.local_name)))
                .collect();
            writeln!(code, "  #setS{index}(v) {{").map_err(format_error)?;
            writeln!(code, "    if (Object.is(this.#s{index}, v)) return;")
                .map_err(format_error)?;
            if selectors.is_empty() {
                writeln!(code, "    this.#s{index} = v;").map_err(format_error)?;
                if c_mask == 0 {
                    writeln!(
                        code,
                        "    __naosMarkStateDirty(this[__naosKernel], {bit_arg});"
                    )
                    .map_err(format_error)?;
                } else {
                    writeln!(
                        code,
                        "    __naosMarkStateDirty(this[__naosKernel], {bit_arg}, {c_mask});"
                    )
                    .map_err(format_error)?;
                }
            } else {
                writeln!(code, "    const p = this.#s{index};").map_err(format_error)?;
                writeln!(code, "    this.#s{index} = v;").map_err(format_error)?;
                writeln!(
                    code,
                    "    __naosMarkStateKeyedDirty(this[__naosKernel], {bit_arg}, {c_mask}, [{}], p, v);",
                    selectors.join(", ")
                )
                .map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
        }

        for &index in &usage.states_update {
            writeln!(
                code,
                "  #updateS{index}(fn) {{ this.#setS{index}(fn(this.#s{index})); }}"
            )
            .map_err(format_error)?;
        }

        for &index in &usage.states_escaped {
            writeln!(
                code,
                "  #accS{index}() {{ return (this.#aS{index} ??= __naosMakeStateAccessor(() => this.#s{index}, (v) => this.#setS{index}(v))); }}"
            )
            .map_err(format_error)?;
        }

        for &index in &usage.computeds_called {
            let computed = &self.module.computed[index];
            let lowered = &self.lowered_computeds[index];
            writeln!(code, "  #c{index}() {{").map_err(format_error)?;
            if lowered.uses_self_alias {
                writeln!(code, "    const __naosSelf = this;").map_err(format_error)?;
            }
            if index < 31 {
                let bit = 1u32 << index;
                writeln!(code, "    const __k = this[__naosKernel];").map_err(format_error)?;
                writeln!(code, "    if (!(__k.cValid & {bit})) {{").map_err(format_error)?;
                writeln!(code, "      this.#cv{index} = ({});", lowered.code)
                    .map_err(format_error)?;
                writeln!(code, "      __k.cValid |= {bit};").map_err(format_error)?;
                writeln!(code, "    }}").map_err(format_error)?;
                writeln!(code, "    return this.#cv{index};").map_err(format_error)?;
            } else {
                writeln!(
                    code,
                    "    return __naosComputedGet(this[__naosKernel], \"{}\", () => ({}));",
                    escape_js_string(&computed.local_name),
                    lowered.code
                )
                .map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
        }

        for &index in &usage.computeds_escaped {
            writeln!(
                code,
                "  #accC{index}() {{ return (this.#aC{index} ??= () => this.#c{index}()); }}"
            )
            .map_err(format_error)?;
        }

        for &index in &usage.events_emitted {
            let event = &self.module.events[index];
            let options = event_options_argument(event);
            writeln!(
                code,
                "  #emit{index}(detail) {{ __naosDispatchEmitter(this, \"{}\", detail{options}); }}",
                escape_js_string(&event.event_name)
            )
            .map_err(format_error)?;
        }

        for &index in &usage.events_escaped {
            let event = &self.module.events[index];
            let options = event_options_argument(event);
            writeln!(
                code,
                "  #accE{index}() {{ return (this.#aE{index} ??= __naosEmitter(this[__naosKernel], \"{}\"{options})); }}",
                escape_js_string(&event.event_name)
            )
            .map_err(format_error)?;
        }

        for &index in &usage.selectors_called {
            let selector = &self.module.keyed_selectors[index];
            let Some(state_idx) = self
                .module
                .states
                .iter()
                .position(|s| s.local_name == selector.source_name)
            else {
                continue;
            };
            writeln!(
                code,
                "  #k{index}(v) {{ return this.#s{state_idx} === v; }}"
            )
            .map_err(format_error)?;
        }

        for &index in &usage.selectors_escaped {
            writeln!(
                code,
                "  #accK{index}() {{ return (this.#aK{index} ??= (v) => this.#k{index}(v)); }}"
            )
            .map_err(format_error)?;
        }

        if usage.uses_host_call {
            writeln!(
                code,
                "  #host() {{ return (this.#h ??= __naosHostApi(this[__naosKernel]))(); }}"
            )
            .map_err(format_error)?;
        }
        if usage.uses_host_escaped {
            writeln!(
                code,
                "  #hostFn() {{ return (this.#h ??= __naosHostApi(this[__naosKernel])); }}"
            )
            .map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_effects(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.effects.is_empty() {
            return Ok(());
        }
        let dirty_params = self.dirty_params();
        writeln!(code, "    effects(__naosInstance, {dirty_params}) {{").map_err(format_error)?;
        let effect_dependencies = self
            .module
            .effects
            .iter()
            .map(|effect| {
                effect_dependencies(
                    &effect.callback,
                    self.module,
                    &self.dependency_cache,
                    self.metadata,
                    callback_body_source,
                )
            })
            .collect::<Vec<_>>();
        // The guard of a single effect already is the early return.
        if effect_dependencies.len() > 1
            && let Some(early_return) = self.dirty_early_return_line(&effect_dependencies)
        {
            writeln!(code, "      {early_return}").map_err(format_error)?;
        }
        for (index, dependencies) in effect_dependencies.iter().enumerate() {
            let effect = &self.module.effects[index];
            let (lowered, snapshots, uses_self) = self.lower_callback_body(&effect.callback, &[]);
            let callback_expr = if snapshots.is_empty() && !uses_self {
                lowered
            } else {
                let mut parts = Vec::new();
                if uses_self {
                    parts.push("const __naosSelf = this;".to_owned());
                }
                parts.extend(snapshots);
                parts.push(format!("return ({lowered})();"));
                format!("() => {{ {} }}", parts.join(" "))
            };
            let guard = match self.dirty_guard_expr(dependencies) {
                Some(condition) => format!("if ({condition}) "),
                None => String::new(),
            };
            writeln!(
                code,
                "      {guard}__naosRunEffect(__naosInstance, {index}, null, null, {callback_expr});"
            )
            .map_err(format_error)?;
        }
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }
    fn emit_module_prelude(&self, code: &mut String) -> CompilerResult<()> {
        if self.module_prelude_lines.is_empty() {
            return Ok(());
        }
        for line in &self.module_prelude_lines {
            writeln!(code, "{line}").map_err(format_error)?;
        }
        writeln!(code).map_err(format_error)?;
        Ok(())
    }

    fn emit_list_methods(&self, code: &mut String) -> CompilerResult<()> {
        for method in &self.list_methods {
            for line in method {
                writeln!(code, "  {line}").map_err(format_error)?;
            }
        }
        Ok(())
    }

    fn emit_update(&self, code: &mut String) -> CompilerResult<()> {
        if self.update_steps.is_empty() {
            return Ok(());
        }
        let dirty_params = self.dirty_params();
        writeln!(code, "    update(__naosInstance, {dirty_params}) {{").map_err(format_error)?;
        let step_dependencies = self
            .update_steps
            .iter()
            .map(|step| step.dependencies.clone())
            .collect::<Vec<_>>();
        let early_return = self.dirty_early_return_line(&step_dependencies);
        // Any target node written by steps with different dependency sets
        // acts as a barrier so writes to the same DOM node never reorder.
        let mut node_dep_sets: BTreeMap<&str, &ReactiveDependencies> = BTreeMap::new();
        let mut conflicting_nodes: BTreeSet<&str> = BTreeSet::new();
        for step in &self.update_steps {
            if let Some(target) = step.target_node.as_deref() {
                if let Some(&prev) = node_dep_sets.get(target) {
                    if prev != &step.dependencies {
                        conflicting_nodes.insert(target);
                    }
                } else {
                    node_dep_sets.insert(target, &step.dependencies);
                }
            }
        }

        let is_groupable = |step: &UpdateStep| -> bool {
            step.is_reorder_safe
                && step
                    .target_node
                    .as_deref()
                    .is_some_and(|node| !conflicting_nodes.contains(node))
        };

        let mut body = String::new();
        let mut blocks = 0;
        // Consecutive groups with the same dependencies, waiting for a
        // different one, so they share one guard.
        let mut pending: Option<(&ReactiveDependencies, Vec<&UpdateStep>)> = None;
        let mut cursor = 0;
        while cursor < self.update_steps.len() {
            if !is_groupable(&self.update_steps[cursor]) {
                // Consecutive barrier steps with identical dependencies still
                // share one guard while keeping their exact order.
                let dependencies = &self.update_steps[cursor].dependencies;
                let mut end = cursor + 1;
                while end < self.update_steps.len()
                    && !is_groupable(&self.update_steps[end])
                    && self.update_steps[end].dependencies == *dependencies
                {
                    end += 1;
                }
                let slice: Vec<&UpdateStep> = self.update_steps[cursor..end].iter().collect();
                blocks += self.queue_update_group(&mut body, &mut pending, dependencies, slice)?;
                cursor = end;
                continue;
            }

            // Collect maximal contiguous run of reorder-safe, non-conflicting steps.
            let run_start = cursor;
            while cursor < self.update_steps.len() && is_groupable(&self.update_steps[cursor]) {
                cursor += 1;
            }
            // Group steps in this run by their dependency set, preserving
            // first-seen group order and original step order within each group.
            let mut groups: Vec<(&ReactiveDependencies, Vec<&UpdateStep>)> = Vec::new();
            for step in &self.update_steps[run_start..cursor] {
                if let Some((_, list)) = groups
                    .iter_mut()
                    .find(|(deps, _)| **deps == step.dependencies)
                {
                    list.push(step);
                } else {
                    groups.push((&step.dependencies, vec![step]));
                }
            }

            // When a reorder-safe run has >= 8 distinct single-bit SMI groups
            // (e.g. sparse binding grids), dispatch via bit extraction + switch
            // so a 1-source tick skips all unrelated buckets in O(dirty bits).
            let mut single_bit_groups: Vec<(u32, Vec<&UpdateStep>)> = Vec::new();
            let mut other_groups: Vec<(&ReactiveDependencies, Vec<&UpdateStep>)> = Vec::new();
            for (deps, steps) in &groups {
                if let ReactiveDependencies::Known(sources) = deps {
                    let (mask, overflow) = self.partition_dependencies(sources);
                    if overflow.is_empty() && mask.count_ones() == 1 {
                        single_bit_groups.push((mask, steps.clone()));
                        continue;
                    }
                }
                other_groups.push((*deps, steps.clone()));
            }

            if single_bit_groups.len() >= 8 {
                blocks += self.flush_update_group(&mut body, pending.take())? + 1;
                let code = &mut body;
                let combined_mask: u32 = single_bit_groups
                    .iter()
                    .fold(0, |acc, (mask, _)| acc | *mask);
                writeln!(
                    code,
                    "      for (let __naosMask = dirty & {combined_mask}; __naosMask; ) {{"
                )
                .map_err(format_error)?;
                writeln!(
                    code,
                    "        const __naosBit = __naosMask & -__naosMask; __naosMask ^= __naosBit;"
                )
                .map_err(format_error)?;
                writeln!(code, "        switch (__naosBit) {{").map_err(format_error)?;
                for (mask, steps) in single_bit_groups {
                    writeln!(code, "          case {mask}: {{").map_err(format_error)?;
                    self.emit_update_step_list(code, &steps, "            ")?;
                    writeln!(code, "            break;").map_err(format_error)?;
                    writeln!(code, "          }}").map_err(format_error)?;
                }
                writeln!(code, "        }}").map_err(format_error)?;
                writeln!(code, "      }}").map_err(format_error)?;
                for (deps, steps) in other_groups {
                    blocks += self.queue_update_group(&mut body, &mut pending, deps, steps)?;
                }
            } else {
                for (deps, steps) in groups {
                    blocks += self.queue_update_group(&mut body, &mut pending, deps, steps)?;
                }
            }
        }
        blocks += self.flush_update_group(&mut body, pending)?;
        // The guard of a single block already is the early return.
        if let Some(early_return) = early_return.filter(|_| blocks > 1) {
            writeln!(code, "      {early_return}").map_err(format_error)?;
        }
        if self.update_uses_self_alias {
            writeln!(code, "      const __naosSelf = this;").map_err(format_error)?;
        }
        code.push_str(&body);
        writeln!(code, "    }},").map_err(format_error)?;
        Ok(())
    }

    /// Adds `steps` to the pending group when both have the same
    /// dependencies; otherwise emits the pending group first. Returns the
    /// number of emitted blocks.
    fn queue_update_group<'s>(
        &self,
        code: &mut String,
        pending: &mut Option<(&'s ReactiveDependencies, Vec<&'s UpdateStep>)>,
        dependencies: &'s ReactiveDependencies,
        steps: Vec<&'s UpdateStep>,
    ) -> CompilerResult<usize> {
        if let Some((pending_dependencies, pending_steps)) = pending
            && *pending_dependencies == dependencies
        {
            pending_steps.extend(steps);
            return Ok(0);
        }
        self.flush_update_group(code, pending.replace((dependencies, steps)))
    }

    fn flush_update_group(
        &self,
        code: &mut String,
        group: Option<(&ReactiveDependencies, Vec<&UpdateStep>)>,
    ) -> CompilerResult<usize> {
        let Some((dependencies, steps)) = group else {
            return Ok(0);
        };
        self.emit_update_group(code, dependencies, &steps, "      ")?;
        Ok(1)
    }

    fn emit_update_group(
        &self,
        code: &mut String,
        dependencies: &ReactiveDependencies,
        steps: &[&UpdateStep],
        indent: &str,
    ) -> CompilerResult<()> {
        match self.dirty_guard_expr(dependencies) {
            Some(condition) => writeln!(code, "{indent}if ({condition}) {{"),
            None => writeln!(code, "{indent}{{"),
        }
        .map_err(format_error)?;
        let inner = format!("{indent}  ");
        self.emit_update_step_list(code, steps, &inner)?;
        writeln!(code, "{indent}}}").map_err(format_error)?;
        Ok(())
    }

    fn emit_update_step_list(
        &self,
        code: &mut String,
        steps: &[&UpdateStep],
        indent: &str,
    ) -> CompilerResult<()> {
        let merged = steps.len() > 1;
        for step in steps {
            let scoped = merged && step_declares_locals(step);
            if scoped {
                writeln!(code, "{indent}{{").map_err(format_error)?;
            }
            let line_indent = if scoped {
                format!("{indent}  ")
            } else {
                indent.to_owned()
            };
            for line in &step.lines {
                writeln!(code, "{line_indent}{line}").map_err(format_error)?;
            }
            if scoped {
                writeln!(code, "{indent}}}").map_err(format_error)?;
            }
        }
        Ok(())
    }

    fn emit_exports(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.options.define {
            let package_version = self.module.package.version.as_ref().map_or_else(
                || "null".to_owned(),
                |version| format!("\"{}\"", escape_js_string(version)),
            );
            writeln!(
                code,
                "__naosDefineComponent(\"{}\", {}, {{ packageName: \"{}\", packageVersion: {package_version} }});",
                escape_js_string(&self.module.tag_name),
                self.module.class_name,
                escape_js_string(&self.module.package.name),
            )
            .map_err(format_error)?;
        }
        if let Some(export_name) = &self.module.export_name {
            writeln!(
                code,
                "export {{ {} as {} }};",
                self.module.class_name, export_name
            )
            .map_err(format_error)?;
        } else {
            writeln!(code, "export {{ {} }};", self.module.class_name).map_err(format_error)?;
        }
        writeln!(code, "export default {};", self.module.class_name).map_err(format_error)?;
        Ok(())
    }

    /// The namespace the HTML parser gives `element` here, so the client
    /// builds the tree the DSD prerender parses into.
    fn element_namespace(&self, tag_name: &str, element: &TemplateElement) -> ElementNamespace {
        let lower_tag_name = tag_name.to_ascii_lowercase();
        match self.math_children {
            // These start tags leave foreign content and are parsed as HTML.
            MathChildren::Inside | MathChildren::AnnotationXml
                if breaks_out_of_foreign_content(&lower_tag_name, element) =>
            {
                ElementNamespace::Html
            }
            // The parser reads `<svg>` as MathML here unless its parent is an
            // `<annotation-xml>`, but the DSD renderer tracks it as SVG and
            // places its hydration markers for SVG, so the client follows.
            MathChildren::Inside | MathChildren::AnnotationXml if lower_tag_name == "svg" => {
                ElementNamespace::Svg
            }
            MathChildren::Inside | MathChildren::AnnotationXml => ElementNamespace::MathMl,
            MathChildren::TokenElement
                if matches!(lower_tag_name.as_str(), "mglyph" | "malignmark") =>
            {
                ElementNamespace::MathMl
            }
            MathChildren::Outside | MathChildren::TokenElement
                if self.svg_children || is_svg_root(tag_name) =>
            {
                ElementNamespace::Svg
            }
            MathChildren::Outside | MathChildren::TokenElement if lower_tag_name == "math" => {
                ElementNamespace::MathMl
            }
            MathChildren::Outside | MathChildren::TokenElement => ElementNamespace::Html,
        }
    }

    /// Sets how the children of an element in `namespace` are parsed and
    /// returns the previous state for [`Self::leave_element_children`].
    fn enter_element_children(
        &mut self,
        tag_name: &str,
        element: &TemplateElement,
        namespace: ElementNamespace,
    ) -> (bool, MathChildren) {
        let previous = (self.svg_children, self.math_children);
        self.svg_children = namespace == ElementNamespace::Svg
            && (is_svg_root(tag_name) || !is_svg_html_integration_point(tag_name));
        self.math_children = if namespace == ElementNamespace::MathMl {
            math_children_of(tag_name, element)
        } else {
            MathChildren::Outside
        };
        previous
    }

    fn leave_element_children(&mut self, previous: (bool, MathChildren)) {
        (self.svg_children, self.math_children) = previous;
    }

    fn create_dom_element(
        &self,
        tag_name: &str,
        variable: &str,
        namespace: ElementNamespace,
    ) -> DomOp {
        // The HTML parser lowercases `<sVg>`; build the same element.
        let tag_name = if is_svg_root(tag_name) {
            "svg"
        } else {
            tag_name
        };
        DomOp::Element {
            variable: variable.to_owned(),
            tag: match namespace {
                // The parser lowercases MathML names, which have no mixed case.
                ElementNamespace::MathMl => tag_name.to_ascii_lowercase(),
                ElementNamespace::Html | ElementNamespace::Svg => tag_name.to_owned(),
            },
            namespace,
        }
    }

    /// Appends a clone of a static template to `parent`.
    fn static_template_append(&self, parent: &str, template_index: usize) -> DomOp {
        DomOp::Append {
            parent: parent.to_owned(),
            child: DomChild::Expression(format!(
                "(__naosStatic{template_index} ??= __naosCreateTemplate`{}`).content.cloneNode(true)",
                escape_js_template_literal(&self.static_templates[template_index])
            )),
        }
    }

    fn emit_element(&mut self, element: &TemplateElement) -> CompilerResult<String> {
        if element.tag_name == "Show" {
            return self.emit_show_control(element);
        }
        if element.tag_name == "Switch" {
            return self.emit_switch_control(element);
        }
        if element.tag_name == "Match" {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> can only be used as a direct child of <Switch>.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        if element.tag_name == "For" {
            return self.emit_for_control(element, ListMountTarget::CreateSpan);
        }
        if element.tag_name == "Index" {
            return self.emit_index_control(element, ListMountTarget::CreateSpan);
        }

        let index = self.next_node_index;
        self.next_node_index += 1;
        let variable = format!("node{index}");
        let field = format!("node{index}");
        let tag_name = self.element_tag_name(element)?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        let namespace = self.element_namespace(&tag_name, element);
        self.node_fields.push(field.clone());
        self.mount_ops
            .push(self.create_dom_element(&tag_name, &variable, namespace));
        self.mount_ops.push(DomOp::field(&field, &variable));

        let field_reference = format!("this.#{field}");
        let mut follows_spread = false;
        self.element_has_spread = has_spread_attribute(element);
        self.element_form_method_implicit = form_method_is_implicit(element);
        self.foreign_attribute_owner = namespace != ElementNamespace::Html;
        let is_select = !is_component_element && tag_name.eq_ignore_ascii_case("select");
        let mut select_value_steps = Vec::new();
        for (attribute_index, attribute) in element.attributes.iter().enumerate() {
            let steps_before = self.update_steps.len();
            self.emit_attribute(
                &variable,
                &field_reference,
                &field,
                attribute,
                &element.tag_name,
                is_component_element,
                follows_spread,
                element.span,
            )?;
            // A later spread must still win over `value`, so the value step
            // stays in attribute order then.
            if is_select
                && matches!(attribute, TemplateAttribute::Named { name, .. } if name == "value")
                && !element.attributes[attribute_index + 1..]
                    .iter()
                    .any(|later| matches!(later, TemplateAttribute::Spread { .. }))
            {
                select_value_steps.extend(self.update_steps.drain(steps_before..));
            }
            if matches!(attribute, TemplateAttribute::Spread { .. }) {
                follows_spread = true;
            }
        }
        let children_steps_start = self.update_steps.len();

        let lower_tag = tag_name.to_ascii_lowercase();

        if lower_tag == "tr"
            && let Some(next_row_index) = self.virtual_thead_row_index.as_mut()
        {
            if !element_has_named_attribute(element, "aria-rowindex") {
                self.mount_ops.push(DomOp::Attribute {
                    target: variable.clone(),
                    name: "aria-rowindex".to_owned(),
                    value: format!("\"{next_row_index}\""),
                    namespace: None,
                });
            }
            *next_row_index += 1;
        }

        let previous_thead_row_index = self.virtual_thead_row_index;
        if lower_tag == "thead"
            && self
                .element_ancestors
                .last()
                .is_some_and(|parent| parent.contains_virtual_list)
        {
            self.virtual_thead_row_index = Some(1);
        }

        self.element_ancestors
            .push(ElementAncestor::new(element, lower_tag, field.clone()));

        let parent_svg = self.svg_children;
        let parent_svg_text = self.svg_text;
        let is_svg_element = parent_svg || is_svg_root(&tag_name);
        let parent_namespaces = self.enter_element_children(&tag_name, element, namespace);
        self.svg_text = self.svg_children
            && is_svg_text_content(&tag_name.to_ascii_lowercase(), parent_svg_text);
        let parent = if namespace == ElementNamespace::Html && tag_name == "template" {
            format!("{variable}.content")
        } else {
            variable.clone()
        };
        if let Some(list) = sole_list_child(element) {
            let container = ListContainer {
                variable: variable.clone(),
                field: field.clone(),
            };
            self.emit_list_into_container(list, &container)?;
        } else if text_only_element_kind(&tag_name, is_svg_element).is_some()
            && children_are_text_only(&element.children)
        {
            self.emit_text_only_children(&variable, &field, &element.children, element.span)?;
        } else {
            let can_hoist_static = !self.svg_children
                && self.math_children == MathChildren::Outside
                && self.virtual_thead_row_index.is_none()
                && !(namespace == ElementNamespace::Html && tag_name == "template");
            self.emit_children(&parent, &element.children, can_hoist_static, element.span)?;
        }
        self.push_select_value_steps(select_value_steps, children_steps_start);

        self.element_ancestors.pop();
        self.virtual_thead_row_index = previous_thead_row_index;
        self.leave_element_children(parent_namespaces);
        self.svg_text = parent_svg_text;
        Ok(variable)
    }

    /// A `<select>` can only select an option that exists, so its `value`
    /// runs after the steps that render its options, and again whenever they
    /// change the options (#237).
    fn push_select_value_steps(&mut self, steps: Vec<UpdateStep>, children_steps_start: usize) {
        let children_dependencies = self.update_steps[children_steps_start..]
            .iter()
            .map(|step| &step.dependencies)
            .fold(
                None,
                |merged: Option<ReactiveDependencies>, dependencies| {
                    Some(match merged {
                        None => dependencies.clone(),
                        Some(merged) => merged.union(dependencies),
                    })
                },
            );
        for mut step in steps {
            if let Some(children_dependencies) = &children_dependencies {
                step.dependencies = step.dependencies.union(children_dependencies);
            }
            self.update_steps.push(step);
        }
    }

    /// Emits `children` into `parent_variable`. When `can_hoist_static` is
    /// true, maximal contiguous runs of parser-safe static HTML children with
    /// at least two elements are serialized into one lazily parsed shared
    /// `<template>` and cloned in a single `append()` (#453).
    fn emit_children(
        &mut self,
        parent_variable: &str,
        children: &[TemplateChild],
        can_hoist_static: bool,
        parent_span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        if !can_hoist_static {
            for child in children {
                self.emit_child(parent_variable, child, parent_span)?;
            }
            return Ok(());
        }
        let ancestors: Vec<String> = self
            .element_ancestors
            .iter()
            .map(|ancestor| ancestor.tag_name.clone())
            .collect();
        let parent_tag = ancestors.last().map(String::as_str);
        // Inside table/select containers, static fragments are only safe when
        // every child is a valid element child (no text nodes or bare tags).
        let table_or_select_parent = matches!(
            parent_tag,
            Some(
                "table"
                    | "colgroup"
                    | "thead"
                    | "tbody"
                    | "tfoot"
                    | "tr"
                    | "select"
                    | "optgroup"
                    | "option"
            )
        );
        let mut index = 0usize;
        while index < children.len() {
            let run_start = index;
            let mut run_elements = 0usize;
            while index < children.len() {
                match &children[index] {
                    TemplateChild::Element(child_element) => {
                        if let Some(count) =
                            self.static_template_element_count(child_element, &ancestors)
                        {
                            run_elements += count;
                            index += 1;
                        } else {
                            break;
                        }
                    }
                    TemplateChild::Text(text) => {
                        if table_or_select_parent && jsx_text_literal(text).is_some() {
                            break;
                        }
                        index += 1;
                    }
                    TemplateChild::Expression(expression) if expression.trim().is_empty() => {
                        index += 1;
                    }
                    _ => break,
                }
            }
            if run_elements >= IMPERATIVE_STATIC_TEMPLATE_MIN_ELEMENTS {
                let mut html = String::new();
                for child in &children[run_start..index] {
                    self.serialize_imperative_static_child(child, &mut html)?;
                }
                let template_index = self.static_templates.len();
                self.static_templates.push(html);
                self.mount_ops
                    .push(self.static_template_append(parent_variable, template_index));
            } else if run_start == index {
                self.emit_child(parent_variable, &children[index], parent_span)?;
                index += 1;
            } else {
                for child in &children[run_start..index] {
                    self.emit_child(parent_variable, child, parent_span)?;
                }
            }
        }
        Ok(())
    }

    fn emit_child(
        &mut self,
        parent_variable: &str,
        child: &TemplateChild,
        parent_span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        match child {
            TemplateChild::Element(child_element) => {
                let child_variable = self.emit_element(child_element)?;
                self.mount_ops
                    .push(DomOp::append_node(parent_variable, &child_variable));
            }
            TemplateChild::List(renderer) => {
                let child_variable =
                    self.emit_list_control(renderer, ListMountTarget::CreateSpan)?;
                self.mount_ops
                    .push(DomOp::append_node(parent_variable, &child_variable));
            }
            TemplateChild::Expression(expression) => {
                self.emit_expression(parent_variable, expression, parent_span)?;
            }
            TemplateChild::Text(text) => {
                self.emit_text(parent_variable, text);
            }
        }
        Ok(())
    }

    /// Returns the number of elements in `element` if it is a completely
    /// static, HTML5-parser-safe subtree that can be cloned from a shared
    /// `<template>` in the imperative backend; otherwise `None`.
    fn static_template_element_count(
        &self,
        element: &TemplateElement,
        ancestors: &[String],
    ) -> Option<usize> {
        if self.svg_children
            || self.math_children != MathChildren::Outside
            || self.virtual_thead_row_index.is_some()
        {
            return None;
        }
        if matches!(
            element.tag_name.as_str(),
            "Show" | "Switch" | "Match" | "For" | "Index"
        ) {
            return None;
        }
        // A `<thead>` inside a virtual table needs `aria-rowindex` stamped on
        // its `<tr>` rows by `emit_element()`.
        if element.tag_name.eq_ignore_ascii_case("thead")
            && self
                .element_ancestors
                .last()
                .is_some_and(|parent| parent.contains_virtual_list)
        {
            return None;
        }
        self.count_static_template_subtree(element, ancestors)
    }

    fn count_static_template_subtree(
        &self,
        element: &TemplateElement,
        ancestors: &[String],
    ) -> Option<usize> {
        let tag_name = self.element_tag_name(element).ok()?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        if !is_component_element && !is_template_safe_html_tag(&tag_name) {
            return None;
        }
        if validate_template_html_nesting(element, &tag_name, ancestors).is_err() {
            return None;
        }
        for attribute in &element.attributes {
            match attribute {
                TemplateAttribute::Spread { .. } => return None,
                TemplateAttribute::Named { name, value } => {
                    if name == "ref" || name == "key" || event_name_from_attribute(name).is_some() {
                        return None;
                    }
                    match value {
                        AttributeValue::Boolean | AttributeValue::Static(_) => {}
                        AttributeValue::Expression(_)
                        | AttributeValue::Element(_)
                        | AttributeValue::EventHandler(_) => return None,
                    }
                }
            }
        }
        let mut child_ancestors = ancestors.to_owned();
        child_ancestors.push(tag_name.to_ascii_lowercase());
        let parent_tag = child_ancestors.last().map(String::as_str);
        let mut total = 1usize;
        for child in &element.children {
            match child {
                TemplateChild::Element(child_element) => {
                    if matches!(
                        child_element.tag_name.as_str(),
                        "Show" | "Switch" | "Match" | "For" | "Index"
                    ) {
                        return None;
                    }
                    total += self.count_static_template_subtree(child_element, &child_ancestors)?;
                }
                TemplateChild::List(_) => return None,
                TemplateChild::Expression(expression) => {
                    if !expression.trim().is_empty() {
                        return None;
                    }
                }
                TemplateChild::Text(text) => {
                    if jsx_text_literal(text).is_some()
                        && matches!(
                            parent_tag,
                            Some(
                                "table"
                                    | "colgroup"
                                    | "thead"
                                    | "tbody"
                                    | "tfoot"
                                    | "tr"
                                    | "select"
                                    | "optgroup"
                            )
                        )
                    {
                        return None;
                    }
                }
            }
        }
        Some(total)
    }

    fn serialize_imperative_static_element(
        &mut self,
        element: &TemplateElement,
        html: &mut String,
    ) -> CompilerResult<()> {
        self.next_node_index += 1;
        let tag_name = self.element_tag_name(element)?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        write!(html, "<{tag_name}").map_err(format_error)?;
        for attribute in &element.attributes {
            self.serialize_template_attribute(html, attribute, is_component_element)?;
        }
        html.push('>');
        if !is_void_html_element(&tag_name) {
            for child in &element.children {
                self.serialize_imperative_static_child(child, html)?;
            }
            write!(html, "</{tag_name}>").map_err(format_error)?;
        }
        Ok(())
    }

    fn serialize_imperative_static_child(
        &mut self,
        child: &TemplateChild,
        html: &mut String,
    ) -> CompilerResult<()> {
        match child {
            TemplateChild::Element(element) => {
                self.serialize_imperative_static_element(element, html)
            }
            TemplateChild::Text(text) => {
                if let Some(value) = jsx_text_literal(text) {
                    self.next_text_index += 1;
                    html.push_str(&escape_html_text(&value));
                }
                Ok(())
            }
            TemplateChild::Expression(_) | TemplateChild::List(_) => Ok(()),
        }
    }

    fn emit_show_control(&mut self, element: &TemplateElement) -> CompilerResult<String> {
        let when = required_expression_attribute(element, "when")?.to_owned();
        let index = self.next_node_index;
        self.next_node_index += 1;
        let variable = format!("node{index}");
        let field = format!("node{index}");
        let content_variable = format!("{variable}Content");
        let content_field = format!("{field}Content");
        let fallback_variable = format!("{variable}Fallback");
        let fallback_field = format!("{field}Fallback");
        let active_field = format!("{field}Active");
        let container = self.control_container();

        self.node_fields.push(field.clone());
        self.node_fields.push(content_field.clone());
        self.node_fields.push(fallback_field.clone());
        self.mark_field_read(&content_field);
        self.mark_field_read(&fallback_field);
        self.control_state_fields
            .push((active_field.clone(), "null"));
        self.mount_ops
            .push(DomOp::control(&variable, container, Some("show")));
        self.mount_ops.push(DomOp::field(&field, &variable));
        self.mount_ops
            .push(DomOp::control(&content_variable, container, None));
        self.mount_ops
            .push(DomOp::field(&content_field, &content_variable));
        self.mount_ops
            .push(DomOp::control(&fallback_variable, container, None));
        self.mount_ops
            .push(DomOp::field(&fallback_field, &fallback_variable));
        self.mount_ops
            .push(DomOp::append_node(&variable, &content_variable));
        self.mount_ops
            .push(DomOp::append_node(&variable, &fallback_variable));

        // The condition is evaluated before the branches' own steps, which
        // run only while their branch is active.
        let when_dependencies = self.dependencies_for_expression(&when);
        let when_lowered = self.lower_update_expr(&when);
        let active = format!("this.#{active_field}");
        let inactive = format!("!{active}");
        // Both containers switch before a branch is built, so a build that
        // fails doesn't leave the other branch on the page.
        let mut lines = vec![
            format!("{active} = Boolean({when_lowered});"),
            control_flow_visibility_update(&format!("this.#{content_field}"), &active, container),
            control_flow_visibility_update(
                &format!("this.#{fallback_field}"),
                &inactive,
                container,
            ),
        ];
        let step_index = self.update_steps.len();

        self.branch_guards
            .push((active.clone(), when_dependencies.clone()));
        let can_hoist_static = !self.svg_children
            && self.math_children == MathChildren::Outside
            && self.virtual_thead_row_index.is_none();
        let is_eager = self.builds_branches_at_mount(element);
        let state = |is_active: bool| BranchState {
            field: active_field.clone(),
            active: is_active.to_string(),
            none: "null",
        };
        let content = self.emit_branch(
            &content_variable,
            &content_field,
            state(true),
            is_eager,
            |generator| {
                generator.emit_children(
                    &content_variable,
                    &element.children,
                    can_hoist_static,
                    element.span,
                )
            },
        );
        self.branch_guards.pop();
        lines.extend(content?.map(|build| build.when(&active)));
        if let Some(fallback) = optional_attribute(element, "fallback") {
            // An update within the first one can come before the condition was
            // evaluated, and then the fallback doesn't exist yet.
            self.branch_guards
                .push((format!("{active} === false"), when_dependencies.clone()));
            let fallback = self.emit_branch(
                &fallback_variable,
                &fallback_field,
                state(false),
                is_eager,
                |generator| {
                    generator.emit_show_fallback(&fallback_variable, fallback, element.span)
                },
            );
            self.branch_guards.pop();
            lines.extend(fallback?.map(|build| build.when(&inactive)));
        }
        let step = self.guarded_update_step(lines, when_dependencies);
        self.update_steps.insert(step_index, step);

        Ok(variable)
    }

    /// Whether inserting the branches of this `<Show>`/`<Switch>` late would
    /// give another result: the `value` of a `<select>` needs its options, and
    /// of a group of radio buttons or `<details>` only one can be selected,
    /// which the order they enter the document decides.
    fn builds_branches_at_mount(&self, control: &TemplateElement) -> bool {
        may_select_in_group(control)
            || self
                .element_ancestors
                .iter()
                .any(|ancestor| ancestor.tag_name == "select")
    }

    /// Emits the content of a branch. `mount()` leaves it out and the update
    /// builds it when the branch first opens, unless it `is_eager` or the
    /// component needs it before: a ref promises its element from the start,
    /// one in a list row runs before the update inserts the branch, and form
    /// actions and virtual lists connect with the component. Text alone isn't
    /// worth it.
    fn emit_branch(
        &mut self,
        variable: &str,
        field: &str,
        state: BranchState,
        is_eager: bool,
        emit: impl FnOnce(&mut Self) -> CompilerResult<()>,
    ) -> CompilerResult<Option<BranchBuild>> {
        let needed_at_mount = |generator: &Self| {
            generator.ref_lines.len()
                + generator.row_ref_count
                + generator.form_enhancement_lines.len()
                + generator.virtual_lists.len()
        };
        let needed_before = needed_at_mount(self);
        let ops_start = self.mount_ops.len();
        let listeners_start = self.listener_lines.len();
        emit(self)?;
        if is_eager
            || needed_at_mount(self) != needed_before
            || !self.mount_ops[ops_start..].iter().any(DomOp::adds_elements)
        {
            return Ok(None);
        }
        let built = LazyBranch::built_field(field);
        self.control_state_fields.push((built, "false"));
        self.lazy_branches.push(LazyBranch {
            field: field.to_owned(),
            variable: variable.to_owned(),
            ops: self.mount_ops.split_off(ops_start),
            listener_lines: self.listener_lines.split_off(listeners_start),
            state,
        });
        Ok(Some(BranchBuild {
            field: field.to_owned(),
        }))
    }

    fn emit_show_fallback(
        &mut self,
        fallback_variable: &str,
        attribute: &TemplateAttribute,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let TemplateAttribute::Named { value, .. } = attribute else {
            return Err(unsupported_at(
                "Show fallback does not support JSX spread attributes.",
                span,
            ));
        };
        match value {
            AttributeValue::Expression(expression) => {
                let trimmed = expression.trim();
                self.emit_expression(fallback_variable, trimmed, span)?;
            }
            AttributeValue::Element(fallback) => {
                let ancestors: Vec<String> = self
                    .element_ancestors
                    .iter()
                    .map(|ancestor| ancestor.tag_name.clone())
                    .collect();
                if self
                    .static_template_element_count(fallback, &ancestors)
                    .is_some_and(|count| count >= IMPERATIVE_STATIC_TEMPLATE_MIN_ELEMENTS)
                {
                    let mut html = String::new();
                    self.serialize_imperative_static_element(fallback, &mut html)?;
                    let template_index = self.static_templates.len();
                    self.static_templates.push(html);
                    self.mount_ops
                        .push(self.static_template_append(fallback_variable, template_index));
                } else {
                    let fallback_child = self.emit_element(fallback)?;
                    self.mount_ops
                        .push(DomOp::append_node(fallback_variable, &fallback_child));
                }
            }
            AttributeValue::Static(value) => {
                self.emit_text(fallback_variable, value);
            }
            AttributeValue::Boolean => {
                return Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                    "Show fallback must have a value.",
                    DIAGNOSTIC_HINT_SHOW,
                    span,
                ));
            }
            AttributeValue::EventHandler(_) => {
                return Err(unsupported_at(
                    "Show fallback cannot be an event handler.",
                    span,
                ));
            }
        }
        Ok(())
    }

    fn emit_switch_control(&mut self, element: &TemplateElement) -> CompilerResult<String> {
        let matches = parse_switch_matches(element)?;
        let index = self.next_node_index;
        self.next_node_index += 1;
        let variable = format!("node{index}");
        let field = format!("node{index}");
        let selected_field = format!("{field}Selected");
        let container = self.control_container();

        self.node_fields.push(field.clone());
        self.control_state_fields
            .push((selected_field.clone(), "-1"));
        self.mount_ops
            .push(DomOp::control(&variable, container, Some("switch")));
        self.mount_ops.push(DomOp::field(&field, &variable));

        let mut branch_fields = Vec::new();
        for match_index in 0..matches.len() {
            let branch_variable = format!("{variable}Match{match_index}");
            let branch_field = format!("{field}Match{match_index}");
            self.node_fields.push(branch_field.clone());
            self.mark_field_read(&branch_field);
            self.mount_ops
                .push(DomOp::control(&branch_variable, container, None));
            self.mount_ops
                .push(DomOp::field(&branch_field, &branch_variable));
            self.mount_ops
                .push(DomOp::append_node(&variable, &branch_variable));
            branch_fields.push(branch_field);
        }

        // Conditions are evaluated in order and stop at the first match, so
        // a later `when` is not evaluated once an earlier branch is chosen.
        let selected = format!("this.#{selected_field}");
        let selected_variable = format!("{field}Selected");
        let mut update_lines = vec![format!("let {selected_variable} = -1;")];
        let mut dependencies = ReactiveDependencies::Known(BTreeSet::new());
        for (match_index, switch_match) in matches.iter().enumerate() {
            let prefix = if match_index == 0 { "" } else { "else " };
            match &switch_match.when {
                Some(when) => {
                    let when_lowered = self.lower_update_expr(when);
                    update_lines.push(format!(
                        "{prefix}if (Boolean({when_lowered})) {selected_variable} = {match_index};"
                    ));
                    dependencies =
                        merge_dependencies(dependencies, &self.dependencies_for_expression(when));
                }
                None => {
                    update_lines.push(format!("{prefix}{selected_variable} = {match_index};"));
                    break;
                }
            }
        }
        update_lines.push(format!("{selected} = {selected_variable};"));
        // All containers switch before a branch is built, as in `<Show>`.
        let mut build_lines = Vec::new();
        let is_eager = self.builds_branches_at_mount(element);
        let step_index = self.update_steps.len();

        for (match_index, switch_match) in matches.iter().enumerate() {
            let branch_variable = format!("{variable}Match{match_index}");
            let branch_field = &branch_fields[match_index];
            let is_selected = format!("{selected} === {match_index}");
            self.branch_guards
                .push((is_selected.clone(), dependencies.clone()));
            let can_hoist_static = !self.svg_children
                && self.math_children == MathChildren::Outside
                && self.virtual_thead_row_index.is_none();
            let state = BranchState {
                field: selected_field.clone(),
                active: match_index.to_string(),
                none: "-1",
            };
            let branch = self.emit_branch(
                &branch_variable,
                branch_field,
                state,
                is_eager,
                |generator| {
                    generator.emit_children(
                        &branch_variable,
                        &switch_match.children,
                        can_hoist_static,
                        element.span,
                    )
                },
            );
            self.branch_guards.pop();
            build_lines.extend(branch?.map(|build| build.when(&is_selected)));
            update_lines.push(control_flow_visibility_update(
                &format!("this.#{branch_field}"),
                &is_selected,
                container,
            ));
        }
        update_lines.extend(build_lines);
        let step = self.guarded_update_step(update_lines, dependencies);
        self.update_steps.insert(step_index, step);

        Ok(variable)
    }

    fn emit_for_control(
        &mut self,
        element: &TemplateElement,
        target: ListMountTarget<'_>,
    ) -> CompilerResult<String> {
        let renderer = parse_for_renderer(element)?;
        self.emit_list_control(renderer, target)
    }

    fn emit_index_control(
        &mut self,
        element: &TemplateElement,
        target: ListMountTarget<'_>,
    ) -> CompilerResult<String> {
        let renderer = parse_index_renderer(element)?;
        self.emit_list_control(renderer, target)
    }

    /// Renders a list that is its parent's only child straight into the parent.
    fn emit_list_into_container(
        &mut self,
        child: &TemplateChild,
        container: &ListContainer,
    ) -> CompilerResult<()> {
        match child {
            TemplateChild::List(renderer) => {
                self.emit_list_control(renderer, ListMountTarget::ExistingParent(container))?;
            }
            TemplateChild::Element(element) if element.tag_name == "For" => {
                self.emit_for_control(element, ListMountTarget::ExistingParent(container))?;
            }
            TemplateChild::Element(element) => {
                self.emit_index_control(element, ListMountTarget::ExistingParent(container))?;
            }
            TemplateChild::Expression(_) | TemplateChild::Text(_) => {}
        }
        Ok(())
    }

    fn emit_list_control(
        &mut self,
        renderer: &ListRenderer,
        target: ListMountTarget<'_>,
    ) -> CompilerResult<String> {
        let index = self.next_node_index;
        self.next_node_index += 1;
        let variable = format!("node{index}");
        let field = format!("node{index}");
        let records_field = format!("{field}Records");
        let order_field = format!("{field}Order");
        let create_method = format!("{field}CreateRecord");
        let patch_method = format!("{field}PatchRecord");
        let items_variable = format!("{field}Items");
        let previous_records_variable = format!("{field}Previous");
        let next_records_variable = format!("{field}NextRecords");
        let nodes_variable = format!("{field}Nodes");
        let retained_variable = format!("{field}Retained");
        let loop_index_variable = format!("{field}Index");
        let value_parameter = format!("{field}Value");
        let record_variable = format!("{field}Record");
        let stale_key_variable = format!("{field}StaleKey");
        let stale_record_variable = format!("{field}StaleRecord");
        let flip_rects_variable = format!("{field}FlipRects");
        let flip_record_variable = format!("{field}FlipRecord");
        let render_prefix = format!("for{index}");
        let row_factory = format!("__naosCreate{}Row", capitalize_ascii(&render_prefix));
        let row_prototype = format!("__naos{}Row", capitalize_ascii(&render_prefix));
        let row_template = self.emit_list_row_template(
            &renderer.template,
            &render_prefix,
            &record_variable,
            renderer,
        )?;
        let keep_alive_limit = renderer.keep_alive;
        let row_has_custom = template_element_has_custom_elements(&renderer.template);
        if row_template
            .listeners
            .iter()
            .any(|listener| !listener.delegated)
        {
            if keep_alive_limit.is_some() {
                self.uses_pooled_event_listeners = true;
            } else {
                self.uses_list_event_listeners = true;
            }
        }
        let uses_flip = matches!(renderer.motion, Some(TemplateListMotion::Flip));
        if uses_flip {
            self.uses_motion_flip = true;
        }
        let row_shadowed = [renderer.item_name.as_str(), renderer.index_name.as_str()];
        let is_virtual = renderer.r#virtual.is_some();
        let is_item_keyed = matches!(renderer.kind, TemplateListKind::ItemKeyed { .. });

        self.node_fields.push(field.clone());
        self.mark_field_read(&field);
        if is_virtual {
            self.uses_list_reconciliation = true;
            self.list_record_fields.push(records_field.clone());
            self.list_order_fields.push(order_field.clone());
        } else {
            if is_item_keyed {
                if keep_alive_limit.is_some() {
                    self.uses_reconcile_keyed_list_pooled = true;
                } else {
                    self.uses_reconcile_keyed_list = true;
                }
            }
            self.list_array_fields.push(records_field.clone());
        }
        match target {
            ListMountTarget::ExistingParent(container) => {
                // The list owns every child of its parent element, so the rows go
                // straight into it (`tbody > tr`, not `tbody > span > tr`).
                self.mount_ops
                    .push(DomOp::field(&field, &container.variable));
                self.node_aliases
                    .push((field.clone(), container.field.clone()));
            }
            ListMountTarget::CreateSpan => {
                let container = self.control_container();
                self.mount_ops
                    .push(DomOp::control(&variable, container, Some("for")));
                self.mount_ops.push(DomOp::field(&field, &variable));
            }
            ListMountTarget::TemplateSpanHole => {
                // The template already contains the `display: contents` anchor
                // span and assigns `this.#{field} = holes[k]`.
            }
        }

        // One detached prototype per row shape. Pure HTML/SVG/MathML rows clone
        // directly in the active document; rows containing custom elements use
        // an inert document + `document.importNode()` so the prototype never
        // upgrades custom elements (#533).
        self.module_prelude_lines
            .push(format!("let {row_prototype};"));
        self.module_prelude_lines
            .push(format!("function {row_factory}() {{"));
        let prototype = dom_expression(
            &row_template.prototype_ops,
            row_has_custom,
            &row_template.root_variable,
        );
        let clone = if row_has_custom {
            format!("return document.importNode(({row_prototype} ??= {prototype}), true);")
        } else {
            format!("return ({row_prototype} ??= {prototype}).cloneNode(true);")
        };
        self.module_prelude_lines
            .extend(clone.lines().map(|line| format!("  {line}")));
        self.module_prelude_lines.push("}".to_owned());

        // Compute externalDirty gating metadata for `#patchRecord` (#533).
        let each_deps = self.list_each_dependencies(renderer);
        let list_base_deps = self.dependencies_for_list_renderer(renderer, &row_template.refs);
        // Rows in a closed `<Show>`/`<Switch>` branch miss updates, so they
        // catch up with all of them when it opens.
        let binding_guards: Vec<ReactiveDependencies> = row_template
            .bindings
            .iter()
            .map(|binding| {
                self.with_branch_guard_dependencies(
                    if binding.external_deps == ReactiveDependencies::Unknown
                        || (binding.uses_row_local && each_deps == ReactiveDependencies::Unknown)
                    {
                        ReactiveDependencies::Unknown
                    } else if binding.uses_row_local {
                        merge_dependencies(each_deps.clone(), &binding.external_deps)
                    } else {
                        binding.external_deps.clone()
                    },
                )
            })
            .collect();
        let list_deps = self.with_branch_guard_dependencies(list_base_deps.clone());
        let use_external_dirty = binding_guards
            .iter()
            .any(|guard| *guard != ReactiveDependencies::Unknown && *guard != list_deps);

        let scope_lines = list_row_binding_scope_lines(renderer, &record_variable);
        let is_index_keyed = matches!(renderer.kind, TemplateListKind::IndexKeyed);
        // A child that gets the `<Index>` accessor itself only updates when
        // the prop changes, so every update hands it a new one.
        let renews_accessor = is_index_keyed
            && row_template
                .bindings
                .iter()
                .any(|binding| binding.write.passes_to_child(&renderer.item_name));
        let new_accessor = format!("{record_variable}.item = () => {record_variable}.value;");
        let item_accessor_line = is_index_keyed.then(|| {
            if renews_accessor {
                format!("const {} = {new_accessor}", renderer.item_name)
            } else {
                format!("const {} = {record_variable}.item;", renderer.item_name)
            }
        });

        // Emit `#createRecord`: clones prototype, walks dynamic holes, installs
        // row listeners, and initializes row bindings in one place.
        let key_param_name = format!("{field}Key");
        let create_sig = if !is_virtual && is_item_keyed {
            format!("#{create_method}({value_parameter}, {loop_index_variable}, {key_param_name})")
        } else {
            format!("#{create_method}({value_parameter}, {loop_index_variable})")
        };
        let mut create_body = Vec::new();
        let mut create_uses_self = false;
        create_body.push(format!(
            "const {} = {row_factory}();",
            row_template.root_variable
        ));
        for line in &row_template.walk_lines {
            create_body.push(line.clone());
        }
        let mut record_properties = Vec::new();
        if !is_virtual && is_item_keyed {
            record_properties.push(format!("key: {key_param_name}"));
        }
        record_properties.push(format!("node: {}", row_template.root_variable));
        record_properties.push(format!("value: {value_parameter}"));
        record_properties.push(format!("index: {loop_index_variable}"));
        record_properties.extend(row_template.record_properties.iter().cloned());
        if is_index_keyed {
            record_properties.push("item: null".to_owned());
        }
        create_body.push(format!(
            "const {record_variable} = {{ {} }};",
            record_properties.join(", ")
        ));
        if is_index_keyed && !renews_accessor {
            create_body.push(new_accessor);
        }
        // Listener options are evaluated once, when the row is created.
        let listener_options = row_template
            .listeners
            .iter()
            .filter_map(|listener| listener.options_expression.as_deref())
            .collect::<Vec<_>>()
            .join("\n");
        create_body.extend(used_scope_lines(&scope_lines, &listener_options));
        // Delegated handlers by event type, as `target: handler` entries.
        let mut delegated: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        for listener in &row_template.listeners {
            let takes_signal =
                handler_takes_signal_with_metadata(&listener.handler_expression, self.metadata);
            let raw_body = handler_body_with_metadata(
                &listener.handler_expression,
                takes_signal.then_some("__naosEventSignal"),
                self.metadata,
            );
            let captured = self
                .lowering_env
                .as_ref()
                .map_or_else(BTreeSet::new, |env| {
                    env.props_captured_by_nested_functions(
                        &listener.handler_expression,
                        &row_shadowed,
                        true,
                    )
                });
            let mut shadowed: Vec<&str> = row_shadowed.to_vec();
            for name in &captured {
                shadowed.push(name.as_str());
            }
            let lowered_body = self.lower_expr(&raw_body, &shadowed);
            let lowered_options = listener.options_expression.as_deref().map(|opt| {
                let lowered = self.lower_expr(opt, &row_shadowed);
                create_uses_self |= lowered.uses_self_alias;
                lowered.code
            });
            let mut handler_body = Vec::new();
            if lowered_body.uses_self_alias {
                handler_body.push("  const __naosSelf = this;".to_owned());
            }
            if let Some(env) = self.lowering_env.as_ref() {
                for prop_name in &captured {
                    handler_body.push(format!(
                        "  const {prop_name} = {};",
                        env.prop_read_expression(prop_name, "this")
                    ));
                }
            }
            for line in used_scope_lines(&scope_lines, &lowered_body.code) {
                handler_body.push(format!("  {line}"));
            }
            handler_body.push(format!("  {}", lowered_body.code));
            if listener.delegated {
                let handlers = delegated.entry(&listener.event_name).or_default();
                handlers.push(format!(
                    "  {}: (__naosEvent, {record_variable}) => {{",
                    listener.target
                ));
                handlers.extend(handler_body.into_iter().map(|line| format!("  {line}")));
                handlers.push("  },".to_owned());
                continue;
            }
            if keep_alive_limit.is_some() {
                create_body.push(format!(
                    "{record_variable}.{} = __naosListenPooled(this[__naosKernel], {}, \"{}\", {record_variable}, {} => {{",
                    listener.dispose_property,
                    listener.target,
                    listener.event_name,
                    listener_parameters(takes_signal)
                ));
            } else {
                create_body.push(format!(
                    "{record_variable}.{} = __naosListen(this[__naosKernel], {}, \"{}\", {} => {{",
                    listener.dispose_property,
                    listener.target,
                    listener.event_name,
                    listener_parameters(takes_signal)
                ));
            }
            create_body.extend(handler_body);
            create_body.push(format!(
                "}}, {});",
                lowered_options.as_deref().unwrap_or("undefined")
            ));
        }
        if !delegated.is_empty() {
            self.uses_delegated_rows = true;
            create_body.push(format!(
                "{}[__naosRow] = {record_variable};",
                row_template.root_variable
            ));
            for (event_name, handlers) in delegated {
                self.listener_lines.push(format!(
                    "__naosDelegateRows(this.#{field}, \"{event_name}\", {{"
                ));
                self.listener_lines.extend(handlers);
                self.listener_lines.push("});".to_owned());
            }
        }
        if !row_template.bindings.is_empty() {
            // The caches hold what the prototype holds, so the first pass
            // writes only values that differ from it.
            let full_pass = if !use_external_dirty {
                ""
            } else if self.has_overflow_sources() {
                ", -1, null"
            } else {
                ", -1"
            };
            create_body.push(format!(
                "this.#{patch_method}({record_variable}, {value_parameter}, {loop_index_variable}{full_pass});"
            ));
        }
        create_body.push(format!("return {record_variable};"));
        let mut method = vec![format!("{create_sig} {{")];
        if create_uses_self {
            method.push("  const __naosSelf = this;".to_owned());
        }
        method.extend(create_body.into_iter().map(|line| format!("  {line}")));
        method.push("}".to_owned());
        self.list_methods.push(method);

        // Emit list-level keyed-selector methods and constructor registrations (#533):
        // one shared callback per `(list, selector, keyProperty)` instead of N per-row closures.
        let outer_guard = (!self.branch_guards.is_empty()).then(|| {
            self.branch_guards
                .iter()
                .map(|(guard, _)| guard.as_str())
                .collect::<Vec<_>>()
                .join(" && ")
        });
        let mut keyed_groups: Vec<(String, Option<String>, Vec<usize>)> = Vec::new();
        for (binding_index, binding) in row_template.bindings.iter().enumerate() {
            let Some(keyed) = &binding.keyed else {
                continue;
            };
            if let Some((_, _, indices)) = keyed_groups.iter_mut().find(|(sel, key_prop, _)| {
                *sel == keyed.selector_name && *key_prop == keyed.key_property
            }) {
                indices.push(binding_index);
            } else {
                keyed_groups.push((
                    keyed.selector_name.clone(),
                    keyed.key_property.clone(),
                    vec![binding_index],
                ));
            }
        }
        let row_has_keyed_selectors = !keyed_groups.is_empty();
        for (group_index, (selector_name, key_property, binding_indices)) in
            keyed_groups.into_iter().enumerate()
        {
            let keyed_method = format!("{field}Keyed{group_index}");
            let mut keyed_body = Vec::new();
            for binding_index in binding_indices {
                keyed_body
                    .extend(row_template.bindings[binding_index].update_lines(&record_variable));
            }
            let scope = used_scope_lines(&scope_lines, &keyed_body.join("\n"));
            keyed_body.splice(0..0, scope);
            let mut method_lines = vec![format!("#{keyed_method}({record_variable}) {{")];
            if row_template.uses_self_alias {
                method_lines.push("  const __naosSelf = this;".to_owned());
            }
            method_lines.extend(keyed_body.into_iter().map(|line| format!("  {line}")));
            method_lines.push("}".to_owned());
            self.list_methods.push(method_lines);

            let rows_expr = if is_virtual {
                if is_item_keyed {
                    format!(
                        "() => this.#{field}Duplicates ? [...this.#{records_field}.values(), ...this.#{field}Duplicates] : this.#{records_field}.values()"
                    )
                } else {
                    format!("() => this.#{records_field}.values()")
                }
            } else {
                format!("() => this.#{records_field}")
            };
            let key_of_expr = key_property
                .as_deref()
                .map(|prop| format!("(r) => r.{prop}"));
            let active_expr = outer_guard
                .as_deref()
                .map(|guard| format!("() => ({guard})"));
            let mut reg_args = vec![
                "kernel".to_owned(),
                format!("\"{}\"", escape_js_string(&selector_name)),
                rows_expr,
                format!("(r) => this.#{keyed_method}(r)"),
            ];
            if key_of_expr.is_some() || active_expr.is_some() {
                reg_args.push(key_of_expr.unwrap_or_else(|| "undefined".to_owned()));
            }
            if let Some(active) = active_expr {
                reg_args.push(active);
            }
            self.list_keyed_registrations
                .push(format!("__naosRegisterKeyedList({});", reg_args.join(", ")));
        }

        // Emit `#patchRecord` once for both virtual and non-virtual lists, with
        // optional `externalDirty` bitmask gating (#533).
        self.emit_list_patch_method(
            renderer,
            &row_template,
            &binding_guards,
            use_external_dirty,
            &patch_method,
            &record_variable,
            &value_parameter,
            &loop_index_variable,
            item_accessor_line.as_deref(),
        );
        let patch_dirty_suffix = if use_external_dirty {
            if self.has_overflow_sources() {
                ", dirty, dirtyOverflow"
            } else {
                ", dirty"
            }
        } else {
            ""
        };
        let lowered_each = self.lower_update_expr(&renderer.each_expression);
        let lowered_key_expr = match &renderer.kind {
            TemplateListKind::ItemKeyed { key } => {
                let raw = list_key_expression(key);
                let lowered = self.lower_expr(&raw, &row_shadowed);
                self.update_uses_self_alias |= lowered.uses_self_alias;
                Some(lowered.code)
            }
            TemplateListKind::IndexKeyed => None,
        };

        if let Some(virtual_config) = renderer.r#virtual.as_deref() {
            let spec = VirtualListSpec::new(field.clone(), virtual_config);
            let virtual_config = &spec.config.clone();
            let aria_mode = resolve_virtual_aria_mode(
                &self.element_ancestors,
                virtual_config,
                matches!(target, ListMountTarget::ExistingParent(_)),
                &renderer.template,
                renderer.span,
            )?;
            let is_horizontal = spec.is_horizontal();
            self.virtual_lists.push(spec);
            let vlist_bit = self.source_bit_arg(&format!("#vlist:{field}"));
            // The jump helpers read `scrollTop` unless they get another function.
            let jump_offset = if is_horizontal {
                ", __naosHorizontalScrollOffset"
            } else {
                ""
            };
            let mut virtual_update_lines = Vec::new();
            let driver_variable = format!("{field}Driver");
            let focused_node_variable = format!("{field}FocusedNode");
            let focused_key_variable = format!("{field}FocusedKey");
            let focused_index_variable = format!("{field}FocusedIndex");
            let focused_next_index_variable = format!("{field}FocusedNextIndex");
            let segments_variable = format!("{field}Segments");
            let segment_variable = format!("{field}Segment");
            let spacer_index_variable = format!("{field}SpacerIndex");
            let retained_spacers_variable = format!("{field}RetainedSpacers");
            let prev_spacer_count_variable = format!("{field}PrevSpacerCount");
            let spacer_variable = format!("{field}Spacer");
            let prev_spacer_variable = format!("{field}PrevSpacer");
            // Only lists with a `ref` can jump. Others keep the plain update.
            let jump_variable = virtual_config
                .r#ref
                .is_some()
                .then(|| format!("{field}Jump"));

            if let Some(list_ref) = &virtual_config.r#ref {
                // Like a state write, a jump waits for the next update: by then
                // the list has the rows written before the call.
                let handle = format!(
                    "{{ scrollToIndex: (index, options) => __naosRequestListJump(this[__naosKernel], {vlist_bit}, this.#{field}Virtual, this.#{field}Jump = [index, options]{jump_offset}) }}"
                );
                self.emit_ref_binding(
                    &handle,
                    &AttributeValue::Expression(list_ref.clone()),
                    renderer.span,
                )?;
            }

            virtual_update_lines.push(format!("const {driver_variable} = this.#{field}Virtual;"));
            if let Some(jump) = &jump_variable {
                virtual_update_lines.push(format!("let {jump} = this.#{field}Jump;"));
                virtual_update_lines.push(format!("let {jump}Pass = 0;"));
                virtual_update_lines.push(format!("while ({driver_variable}) {{"));
            } else {
                virtual_update_lines.push(format!("if ({driver_variable}) {{"));
            }
            virtual_update_lines.push(format!(
                "  const {items_variable} = __naosListItems({lowered_each});"
            ));
            let is_measured = matches!(
                virtual_config.layout,
                TemplateListVirtualLayout::Measured(_)
            );
            // Finds the reader's rows in the new items and keeps them in place.
            let key_expression = lowered_key_expr.as_ref().unwrap_or(&renderer.index_name);
            virtual_update_lines.push(format!(
                "  __naosVirtualSyncItems({driver_variable}, this.#{field}Items, {items_variable}, ({}, {}) => ({key_expression}));",
                renderer.item_name, renderer.index_name
            ));
            virtual_update_lines.push(format!("  this.#{field}Items = {items_variable};"));
            if let Some(jump) = &jump_variable {
                virtual_update_lines.push(format!(
                    "  if ({jump}Pass === 0) this.#{field}Jump = undefined;"
                ));
            }
            if let VirtualAriaMode::TableRow {
                rowcount_target_field: Some(ref target_field),
                ref header_rows,
                ..
            } = aria_mode
            {
                self.mark_field_read(target_field);
                virtual_update_lines.push(format!(
                    "  this.#{target_field}.setAttribute(\"aria-rowcount\", String({header_rows} + {items_variable}.length));"
                ));
            }
            virtual_update_lines.push(format!(
                "  const {previous_records_variable} = this.#{records_field};"
            ));
            virtual_update_lines.push(format!(
                "  const {focused_node_variable} = __naosVirtualResolveFocusedChild(this.#{field});"
            ));
            virtual_update_lines.push(format!("  let {focused_key_variable};"));
            virtual_update_lines.push(format!("  let {focused_index_variable} = -1;"));
            virtual_update_lines.push(format!("  if ({focused_node_variable} !== null) {{"));
            virtual_update_lines.push(format!(
                "    for (const [{stale_key_variable}, {stale_record_variable}] of {previous_records_variable}) {{"
            ));
            virtual_update_lines.push(format!(
                "      if ({stale_record_variable}.node === {focused_node_variable}) {{"
            ));
            virtual_update_lines.push(format!(
                "        {focused_key_variable} = {stale_key_variable};"
            ));
            virtual_update_lines.push(format!(
                "        {focused_index_variable} = {stale_record_variable}.index;"
            ));
            virtual_update_lines.push("        break;".to_owned());
            virtual_update_lines.push("      }".to_owned());
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push("  }".to_owned());

            let key_expr_for_lookup = lowered_key_expr
                .clone()
                .unwrap_or_else(|| renderer.index_name.clone());
            virtual_update_lines.push(format!("  let {focused_next_index_variable} = -1;"));
            virtual_update_lines.push(format!("  if ({focused_key_variable} !== undefined) {{"));
            virtual_update_lines.push(format!(
                "    if ({focused_index_variable} >= 0 && {focused_index_variable} < {items_variable}.length) {{"
            ));
            virtual_update_lines.push(format!(
                "      const {} = {items_variable}[{focused_index_variable}];",
                renderer.item_name
            ));
            virtual_update_lines.push(format!(
                "      const {} = {focused_index_variable};",
                renderer.index_name
            ));
            virtual_update_lines.push(format!(
                "      if (({key_expr_for_lookup}) === {focused_key_variable}) {focused_next_index_variable} = {focused_index_variable};"
            ));
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push(format!("    if ({focused_next_index_variable} === -1) {{"));
            virtual_update_lines.push(format!(
                "      for (let {loop_index_variable} = 0; {loop_index_variable} < {items_variable}.length; {loop_index_variable} += 1) {{"
            ));
            virtual_update_lines.push(format!(
                "        const {} = {items_variable}[{loop_index_variable}];",
                renderer.item_name
            ));
            virtual_update_lines.push(format!(
                "        const {} = {loop_index_variable};",
                renderer.index_name
            ));
            virtual_update_lines.push(format!(
                "        if (({key_expr_for_lookup}) === {focused_key_variable}) {{ {focused_next_index_variable} = {loop_index_variable}; break; }}"
            ));
            virtual_update_lines.push("      }".to_owned());
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push("  }".to_owned());

            // A list that starts with a jump reserves its full size first, so it
            // never creates the rows at the top.
            let first_jump = jump_variable.as_ref().map_or_else(String::new, |jump| {
                format!(
                    "{jump} && {jump}Pass === 0 && {previous_records_variable}.size === 0 ? [{{ kind: \"spacer\", size: {driver_variable}.total }}] : "
                )
            });
            virtual_update_lines.push(format!(
                "  const {segments_variable} = {first_jump}{driver_variable}.segments({focused_next_index_variable} === -1 ? undefined : [{focused_next_index_variable}]);"
            ));
            let mut dispose_lines = list_dispose_lines(&row_template, &stale_record_variable);
            if is_measured {
                dispose_lines.push(format!(
                    "{driver_variable}.unobserveRow({stale_record_variable}.node);"
                ));
            }
            let track_duplicates = !dispose_lines.is_empty() || row_has_keyed_selectors;
            let duplicates =
                is_item_keyed.then(|| ListDuplicateKeys::new(&field, track_duplicates));
            if let Some(duplicates) = &duplicates {
                if self.mode != CompileMode::Production {
                    self.uses_duplicate_key_warning = true;
                }
                if duplicates.local.is_some() {
                    self.list_duplicate_fields.push(duplicates.field.clone());
                }
            }
            virtual_update_lines.push(format!("  const {next_records_variable} = new Map();"));
            virtual_update_lines.push(format!("  const {nodes_variable} = [];"));
            virtual_update_lines.push(format!("  let {retained_variable} = 0;"));
            if let Some(local) = duplicates
                .as_ref()
                .and_then(|duplicates| duplicates.local.as_ref())
            {
                virtual_update_lines.push(format!("  let {local};"));
            }
            virtual_update_lines.push(format!("  let {spacer_index_variable} = 0;"));
            virtual_update_lines.push(format!("  let {retained_spacers_variable} = 0;"));
            virtual_update_lines.push(format!(
                "  const {prev_spacer_count_variable} = this.#{field}SpacerCount;"
            ));
            virtual_update_lines.push(format!(
                "  for (const {segment_variable} of {segments_variable}) {{"
            ));
            virtual_update_lines.push(format!(
                "    if ({segment_variable}.kind === \"spacer\") {{"
            ));
            virtual_update_lines.push(format!(
                "      const {prev_spacer_variable} = this.#{field}Spacers[{spacer_index_variable}];"
            ));
            virtual_update_lines.push(format!(
                "      const {spacer_variable} = {}(this.#{field}, {prev_spacer_variable}, {segment_variable}.size);",
                if is_horizontal {
                    "__naosVirtualSyncHorizontalSpacer"
                } else {
                    "__naosVirtualSyncSpacer"
                }
            ));
            virtual_update_lines.push(format!(
                "      this.#{field}Spacers[{spacer_index_variable}] = {spacer_variable};"
            ));
            virtual_update_lines.push(format!(
                "      if ({prev_spacer_variable} === {spacer_variable} && {spacer_index_variable} < {prev_spacer_count_variable}) {retained_spacers_variable} += 1;"
            ));
            virtual_update_lines.push(format!("      {spacer_index_variable} += 1;"));
            virtual_update_lines.push(format!("      {nodes_variable}.push({spacer_variable});"));
            virtual_update_lines.push("      continue;".to_owned());
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push(format!(
                "    for (let {loop_index_variable} = {segment_variable}.start; {loop_index_variable} < {segment_variable}.end; {loop_index_variable} += 1) {{"
            ));
            virtual_update_lines.push(format!(
                "      const {} = {loop_index_variable};",
                renderer.index_name
            ));
            let item_value = match &renderer.kind {
                TemplateListKind::ItemKeyed { .. } => {
                    let key_expression = lowered_key_expr.as_deref().unwrap_or("");
                    virtual_update_lines.push(format!(
                        "      const {} = {items_variable}[{loop_index_variable}];",
                        renderer.item_name
                    ));
                    virtual_update_lines.push(format!(
                        "      const {render_prefix}Key = {key_expression};"
                    ));
                    renderer.item_name.clone()
                }
                TemplateListKind::IndexKeyed => {
                    virtual_update_lines.push(format!(
                        "      const {render_prefix}Key = {loop_index_variable};"
                    ));
                    format!("{items_variable}[{loop_index_variable}]")
                }
            };
            let key_variable = format!("{render_prefix}Key");
            match &duplicates {
                Some(duplicates) => virtual_update_lines.extend(
                    duplicates
                        .lookup_lines(
                            &record_variable,
                            &key_variable,
                            &previous_records_variable,
                            &next_records_variable,
                        )
                        .map(|line| format!("      {line}")),
                ),
                None => virtual_update_lines.push(format!(
                    "      let {record_variable} = {previous_records_variable}.get({key_variable});"
                )),
            }
            virtual_update_lines.push(format!("      if ({record_variable} === undefined) {{"));
            virtual_update_lines.push(format!(
                "        {record_variable} = this.#{create_method}({item_value}, {loop_index_variable});"
            ));
            virtual_update_lines.push("      } else {".to_owned());
            virtual_update_lines.push(format!("        {retained_variable} += 1;"));
            virtual_update_lines.push(format!(
                "        this.#{patch_method}({record_variable}, {item_value}, {loop_index_variable}{patch_dirty_suffix});"
            ));
            virtual_update_lines.push("      }".to_owned());

            match &aria_mode {
                VirtualAriaMode::SetPos {
                    write_setsize,
                    write_posinset,
                } => {
                    if *write_setsize {
                        virtual_update_lines.push(format!(
                            "      if ({record_variable}.__vSetSize !== {items_variable}.length) {{ {record_variable}.__vSetSize = {items_variable}.length; {record_variable}.node.setAttribute(\"aria-setsize\", String({items_variable}.length)); }}"
                        ));
                    }
                    if *write_posinset {
                        virtual_update_lines.push(format!(
                            "      if ({record_variable}.__vPosInSet !== {loop_index_variable}) {{ {record_variable}.__vPosInSet = {loop_index_variable}; {record_variable}.node.setAttribute(\"aria-posinset\", String({loop_index_variable} + 1)); }}"
                        ));
                    }
                }
                VirtualAriaMode::TableRow {
                    header_rows,
                    write_rowindex,
                    ..
                } => {
                    if *write_rowindex {
                        virtual_update_lines.push(format!(
                            "      if ({record_variable}.__vRowIndex !== {loop_index_variable}) {{ {record_variable}.__vRowIndex = {loop_index_variable}; {record_variable}.node.setAttribute(\"aria-rowindex\", String({header_rows} + {loop_index_variable} + 1)); }}"
                        ));
                    }
                }
            }

            if is_measured {
                virtual_update_lines.push(format!(
                    "      {driver_variable}.observeRow({record_variable}.node, {loop_index_variable});"
                ));
            }
            match &duplicates {
                Some(duplicates) => virtual_update_lines.extend(
                    duplicates
                        .store_lines(
                            &record_variable,
                            &key_variable,
                            &next_records_variable,
                            &field,
                            self.mode,
                        )
                        .into_iter()
                        .map(|line| format!("      {line}")),
                ),
                None => virtual_update_lines.push(format!(
                    "      {next_records_variable}.set({key_variable}, {record_variable});"
                )),
            }
            virtual_update_lines.push(format!(
                "      {nodes_variable}.push({record_variable}.node);"
            ));
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push("  }".to_owned());
            virtual_update_lines.push(format!(
                "  this.#{field}SpacerCount = {spacer_index_variable};"
            ));

            if !dispose_lines.is_empty() {
                virtual_update_lines.push(format!(
                    "  if ({retained_variable} !== {previous_records_variable}.size) {{"
                ));
                virtual_update_lines.push(format!(
                    "    for (const [{stale_key_variable}, {stale_record_variable}] of {previous_records_variable}) {{"
                ));
                virtual_update_lines.push(format!(
                    "      if ({next_records_variable}.get({stale_key_variable}) !== {stale_record_variable}) {{"
                ));
                for line in &dispose_lines {
                    virtual_update_lines.push(format!("        {line}"));
                }
                virtual_update_lines.push("      }".to_owned());
                virtual_update_lines.push("    }".to_owned());
                virtual_update_lines.push("  }".to_owned());
                if let Some(duplicates) = &duplicates {
                    virtual_update_lines.extend(
                        duplicates
                            .release_lines(&stale_record_variable, &dispose_lines)
                            .into_iter()
                            .map(|line| format!("  {line}")),
                    );
                }
            } else if let Some(duplicates) = &duplicates
                && let Some(local) = &duplicates.local
            {
                virtual_update_lines.push(format!("  this.#{} = {local};", duplicates.field));
            }

            virtual_update_lines.push(format!(
                "  this.#{records_field} = {next_records_variable};"
            ));
            virtual_update_lines.push(format!(
                "  __naosReconcileKeyedNodes(this.#{field}, {nodes_variable}, this.#{order_field}, {retained_variable} + {retained_spacers_variable});"
            ));
            virtual_update_lines.push(format!("  this.#{order_field} = {nodes_variable};"));

            if !row_template.refs.is_empty() {
                let rows = duplicates.as_ref().map_or_else(
                    || format!("{next_records_variable}.values()"),
                    |duplicates| duplicates.rows_expression(&next_records_variable),
                );
                virtual_update_lines.push(format!("  for (const {record_variable} of {rows}) {{"));
                virtual_update_lines.extend(
                    row_ref_lines(renderer, &row_template.refs, &record_variable)
                        .into_iter()
                        .map(|line| format!("    {line}")),
                );
                virtual_update_lines.push("  }".to_owned());
            }

            if let Some(jump) = &jump_variable {
                // The list has its new size now, so the jump can reach every row.
                // Render the rows it lands on in the same update, and jump again
                // until they stay the same: rows shorter than their estimate move
                // the end of the list. An empty or hidden list keeps the jump.
                self.uses_list_jumps = true;
                virtual_update_lines.push(format!("  if ({jump}) {{"));
                virtual_update_lines
                    .push(format!("    const {{ start, end }} = {driver_variable};"));
                virtual_update_lines.push(format!(
                    "    if (!__naosRunListJump(this[__naosKernel], {vlist_bit}, this.#{field}, {driver_variable}, {jump}, {items_variable}.length{jump_offset})) {{ this.#{field}Jump ??= {jump}; {jump} = undefined; }}"
                ));
                virtual_update_lines.push(format!(
                    "    if (({next_records_variable}.size === 0 || start !== {driver_variable}.start || end !== {driver_variable}.end) && ++{jump}Pass < 5) continue;"
                ));
                virtual_update_lines.push("  }".to_owned());
            }

            if is_horizontal {
                let size = match &virtual_config.layout {
                    TemplateListVirtualLayout::Fixed(size) => format!(", {}", size.source()),
                    TemplateListVirtualLayout::Measured(_) => String::new(),
                };
                virtual_update_lines.extend(development_line(
                    self.mode,
                    &format!(
                        "__naosCheckHorizontalList(this.localName, this.#{field}, {driver_variable}.scroller{size});"
                    ),
                ).map(|line| format!("  {line}")));
            }
            virtual_update_lines.push(format!(
                "  if ({focused_key_variable} !== undefined && {focused_next_index_variable} !== -1 && ({focused_next_index_variable} < {driver_variable}.start || {focused_next_index_variable} >= {driver_variable}.end)) {{"
            ));
            virtual_update_lines.push(format!(
                "    const {record_variable} = {next_records_variable}.get({focused_key_variable});"
            ));
            virtual_update_lines.push(format!(
                "    if ({record_variable} && this.#{field}FocusPinnedNode !== {record_variable}.node) {{"
            ));
            virtual_update_lines.push(format!("      this.#{field}FocusCleanup?.();"));
            virtual_update_lines.push(format!(
                "      this.#{field}FocusPinnedNode = {record_variable}.node;"
            ));
            virtual_update_lines.push(format!(
                "      this.#{field}FocusCleanup = __naosVirtualWatchPinnedFocusOut({record_variable}.node, () => {{ this.#{field}FocusCleanup = undefined; this.#{field}FocusPinnedNode = undefined; __naosMarkStructuralDirty(this[__naosKernel], {vlist_bit}); __naosScheduleFlush(this[__naosKernel]); }}, __naosLifecycleSignal(this[__naosKernel]));"
            ));
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push(format!("  }} else if (this.#{field}FocusCleanup) {{"));
            virtual_update_lines.push(format!("    this.#{field}FocusCleanup();"));
            virtual_update_lines.push(format!("    this.#{field}FocusCleanup = undefined;"));
            virtual_update_lines.push(format!("    this.#{field}FocusPinnedNode = undefined;"));
            virtual_update_lines.push("  }".to_owned());
            if let Some(on_range_change) = &virtual_config.on_range_change {
                let lowered_cb = self.lower_update_expr(on_range_change);
                let range_start_variable = format!("{field}RangeStart");
                let range_end_variable = format!("{field}RangeEnd");
                let range_count_variable = format!("{field}RangeCount");
                let range_cb_variable = format!("{field}OnRangeChange");
                virtual_update_lines.push(format!(
                    "  const {range_start_variable} = {driver_variable}.start;"
                ));
                virtual_update_lines.push(format!(
                    "  const {range_end_variable} = {driver_variable}.end;"
                ));
                virtual_update_lines.push(format!(
                    "  const {range_count_variable} = {items_variable}.length;"
                ));
                virtual_update_lines.push(format!(
                    "  if ({range_start_variable} !== this.#{field}RangeStart || {range_end_variable} !== this.#{field}RangeEnd || {range_count_variable} !== this.#{field}RangeCount) {{"
                ));
                virtual_update_lines.push(format!(
                    "    this.#{field}RangeStart = {range_start_variable};"
                ));
                virtual_update_lines
                    .push(format!("    this.#{field}RangeEnd = {range_end_variable};"));
                virtual_update_lines.push(format!(
                    "    this.#{field}RangeCount = {range_count_variable};"
                ));
                virtual_update_lines
                    .push(format!("    const {range_cb_variable} = ({lowered_cb});"));
                virtual_update_lines.push(format!(
                    "    if (typeof {range_cb_variable} === \"function\") {{"
                ));
                virtual_update_lines.push(format!(
                    "      queueMicrotask(() => {{ {range_cb_variable}({{ start: {range_start_variable}, end: {range_end_variable}, count: {range_count_variable} }}); }});"
                ));
                virtual_update_lines.push("    }".to_owned());
                virtual_update_lines.push("  }".to_owned());
            }
            if jump_variable.is_some() {
                virtual_update_lines.push("  break;".to_owned());
            }
            virtual_update_lines.push("}".to_owned());

            let dependencies = match list_base_deps {
                ReactiveDependencies::Known(mut sources) => {
                    sources.insert(format!("#vlist:{field}"));
                    ReactiveDependencies::Known(sources)
                }
                ReactiveDependencies::Unknown => ReactiveDependencies::Unknown,
            };
            self.push_update_lines(virtual_update_lines, dependencies);
            return Ok(variable);
        }

        // Non-virtual list update: array-first two-ended reconciliation for
        // item-keyed `<For>` and direct prefix/tail array sync for `<Index>` (#533).
        let mut update_lines = vec![format!(
            "const {items_variable} = __naosListItems({lowered_each});"
        )];
        if uses_flip {
            let flip_changed = format!("{field}FlipChanged");
            update_lines.push(format!("let {flip_rects_variable};"));
            update_lines.push(format!(
                "let {flip_changed} = {items_variable}.length !== this.#{records_field}.length;"
            ));
            if let Some(key_expression) = &lowered_key_expr {
                update_lines.push(format!(
                    "for (let {loop_index_variable} = 0; !{flip_changed} && {loop_index_variable} < {items_variable}.length; {loop_index_variable} += 1) {{"
                ));
                update_lines.push(format!(
                    "  const {flip_record_variable} = this.#{records_field}[{loop_index_variable}];"
                ));
                update_lines.push(format!(
                    "  const {} = {loop_index_variable};",
                    renderer.index_name
                ));
                update_lines.push(format!(
                    "  const {} = {items_variable}[{loop_index_variable}];",
                    renderer.item_name
                ));
                update_lines.push(format!(
                    "  if ({flip_record_variable}.dup || {flip_record_variable}.key !== ({key_expression})) {flip_changed} = true;"
                ));
                update_lines.push("}".to_owned());
            }
            update_lines.push(format!("if ({flip_changed}) {{"));
            update_lines.push(format!("  {flip_rects_variable} = new Map();"));
            update_lines.push(format!(
                "  for (const {flip_record_variable} of this.#{records_field}) {{"
            ));
            update_lines.push(format!(
                "    if (!{flip_record_variable}.dup) {flip_rects_variable}.set({flip_record_variable}.node, {flip_record_variable}.node.getBoundingClientRect());"
            ));
            update_lines.push("  }".to_owned());
            update_lines.push("}".to_owned());
        }

        let dispose_lines = list_dispose_lines(&row_template, &stale_record_variable);
        if is_item_keyed {
            let key_expression = lowered_key_expr.as_deref().unwrap_or("");
            let dispose_arg = if dispose_lines.is_empty() {
                None
            } else {
                Some(format!(
                    "({stale_record_variable}) => {{ {} }}",
                    dispose_lines.join(" ")
                ))
            };
            let warn_arg = match self.mode {
                CompileMode::Production => None,
                CompileMode::Development => {
                    self.uses_duplicate_key_warning = true;
                    Some(format!(
                        "({field}Key) => __naosWarnDuplicateKey(this.#{field}, this.localName, {field}Key)"
                    ))
                }
                CompileMode::Auto => {
                    self.uses_duplicate_key_warning = true;
                    Some(format!(
                        "(import.meta.env?.DEV ?? true) ? ({field}Key) => __naosWarnDuplicateKey(this.#{field}, this.localName, {field}Key) : undefined"
                    ))
                }
            };
            if let Some(limit) = keep_alive_limit {
                self.keep_alive_lists.push(KeepAliveListSpec {
                    field: field.clone(),
                    stale_record_variable: stale_record_variable.clone(),
                    dispose_lines,
                });
                let restore_arg = use_external_dirty.then(|| {
                    let full_dirty = if self.has_overflow_sources() {
                        ", -1, null"
                    } else {
                        ", -1"
                    };
                    format!(
                        "({record_variable}, {value_parameter}, {loop_index_variable}) => this.#{patch_method}({record_variable}, {value_parameter}, {loop_index_variable}{full_dirty})"
                    )
                });
                let mut park_lines: Vec<String> = row_template
                    .refs
                    .iter()
                    .map(|binding| format!("{stale_record_variable}.{}();", binding.property))
                    .collect();
                for listener in row_template.listeners.iter().filter(|listener| {
                    !listener.delegated
                        && handler_takes_signal_with_metadata(
                            &listener.handler_expression,
                            self.metadata,
                        )
                }) {
                    park_lines.push(format!(
                        "{stale_record_variable}.{}(true);",
                        listener.dispose_property
                    ));
                }
                let on_park_arg = (!park_lines.is_empty()).then(|| {
                    format!(
                        "({stale_record_variable}) => {{ {} }}",
                        park_lines.join(" ")
                    )
                });
                let mut trailing: Vec<Option<String>> =
                    vec![restore_arg, dispose_arg, on_park_arg, warn_arg];
                while trailing.last().is_some_and(Option::is_none) {
                    trailing.pop();
                }
                let trailing_args = trailing
                    .into_iter()
                    .map(|arg| format!(", {}", arg.as_deref().unwrap_or("undefined")))
                    .collect::<String>();
                update_lines.push(format!(
                    "this.#{records_field} = __naosReconcileKeyedListPooled(this.#{field}, this.#{records_field}, {items_variable}, ({}, {}) => ({key_expression}), ({value_parameter}, {loop_index_variable}, {key_param_name}) => this.#{create_method}({value_parameter}, {loop_index_variable}, {key_param_name}), ({record_variable}, {value_parameter}, {loop_index_variable}) => this.#{patch_method}({record_variable}, {value_parameter}, {loop_index_variable}{patch_dirty_suffix}), this.#{field}Pool, {limit}{trailing_args});",
                    renderer.item_name, renderer.index_name
                ));
            } else {
                let trailing_args = match (dispose_arg, warn_arg) {
                    (None, None) => String::new(),
                    (Some(dispose), None) => format!(", {dispose}"),
                    (None, Some(warn)) => format!(", undefined, {warn}"),
                    (Some(dispose), Some(warn)) => format!(", {dispose}, {warn}"),
                };
                update_lines.push(format!(
                    "this.#{records_field} = __naosReconcileKeyedList(this.#{field}, this.#{records_field}, {items_variable}, ({}, {}) => ({key_expression}), ({value_parameter}, {loop_index_variable}, {key_param_name}) => this.#{create_method}({value_parameter}, {loop_index_variable}, {key_param_name}), ({record_variable}, {value_parameter}, {loop_index_variable}) => this.#{patch_method}({record_variable}, {value_parameter}, {loop_index_variable}{patch_dirty_suffix}){trailing_args});",
                    renderer.item_name, renderer.index_name
                ));
            }
        } else {
            let shared_var = format!("{field}Shared");
            update_lines.push(format!(
                "const {previous_records_variable} = this.#{records_field};"
            ));
            update_lines.push(format!(
                "const {shared_var} = {previous_records_variable}.length < {items_variable}.length ? {previous_records_variable}.length : {items_variable}.length;"
            ));
            update_lines.push(format!(
                "for (let {loop_index_variable} = 0; {loop_index_variable} < {shared_var}; {loop_index_variable} += 1) this.#{patch_method}({previous_records_variable}[{loop_index_variable}], {items_variable}[{loop_index_variable}], {loop_index_variable}{patch_dirty_suffix});"
            ));
            update_lines.push(format!(
                "for (let {loop_index_variable} = {shared_var}; {loop_index_variable} < {items_variable}.length; {loop_index_variable} += 1) {{ const {record_variable} = this.#{create_method}({items_variable}[{loop_index_variable}], {loop_index_variable}); {previous_records_variable}.push({record_variable}); this.#{field}.append({record_variable}.node); }}"
            ));
            update_lines.push(format!(
                "for (let {loop_index_variable} = {previous_records_variable}.length - 1; {loop_index_variable} >= {items_variable}.length; {loop_index_variable} -= 1) {{ const {stale_record_variable} = {previous_records_variable}.pop(); this.#{field}.removeChild({stale_record_variable}.node);{} }}",
                if dispose_lines.is_empty() {
                    String::new()
                } else {
                    format!(" {}", dispose_lines.join(" "))
                }
            ));
        }

        if !row_template.refs.is_empty() {
            update_lines.push(format!(
                "for (const {record_variable} of this.#{records_field}) {{"
            ));
            update_lines.extend(
                row_ref_lines(renderer, &row_template.refs, &record_variable)
                    .into_iter()
                    .map(|line| format!("  {line}")),
            );
            update_lines.push("}".to_owned());
        }
        if uses_flip {
            update_lines.push(format!(
                "if ({flip_rects_variable} !== undefined) __naosFlipMovedElements({flip_rects_variable});"
            ));
        }
        self.push_update_lines(update_lines, list_base_deps);

        Ok(variable)
    }

    fn list_each_dependencies(&self, renderer: &ListRenderer) -> ReactiveDependencies {
        let mut deps = self.dependencies_for_expression(&renderer.each_expression);
        if let TemplateListKind::ItemKeyed {
            key: TemplateListKey::Expression(key),
        } = &renderer.kind
        {
            let mut key_deps = self.dependencies_for_expression(key);
            if let ReactiveDependencies::Known(ref mut sources) = key_deps {
                sources.remove(&renderer.item_name);
                sources.remove(&renderer.index_name);
            }
            deps = merge_dependencies(deps, &key_deps);
        }
        deps
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_list_patch_method(
        &mut self,
        renderer: &ListRenderer,
        row_template: &ListRowTemplate,
        binding_guards: &[ReactiveDependencies],
        use_external_dirty: bool,
        patch_method: &str,
        record_variable: &str,
        value_parameter: &str,
        loop_index_variable: &str,
        item_accessor_line: Option<&str>,
    ) {
        let mut patch_body = Vec::new();
        let (value_name, index_name) = match &renderer.kind {
            TemplateListKind::ItemKeyed { .. } => {
                (renderer.item_name.clone(), loop_index_variable.to_owned())
            }
            TemplateListKind::IndexKeyed => {
                (value_parameter.to_owned(), renderer.index_name.clone())
            }
        };
        patch_body.push(format!("{record_variable}.value = {value_name};"));
        patch_body.push(format!("{record_variable}.index = {index_name};"));
        if let Some(line) = item_accessor_line {
            patch_body.push(line.to_owned());
        }
        let index_line_position = patch_body.len();
        let mut start = 0;
        while start < row_template.bindings.len() {
            let guard_expr = if use_external_dirty {
                self.guard_expr(&binding_guards[start], ROW_DIRTY)
            } else {
                None
            };
            let mut end = start + 1;
            if use_external_dirty {
                while end < row_template.bindings.len()
                    && binding_guards[end] == binding_guards[start]
                {
                    end += 1;
                }
            } else {
                end = row_template.bindings.len();
            }
            let indent = if guard_expr.is_some() { "  " } else { "" };
            if let Some(guard) = &guard_expr {
                patch_body.push(format!("if ({guard}) {{"));
            }
            for binding in &row_template.bindings[start..end] {
                for line in binding.update_lines(record_variable) {
                    patch_body.push(format!("{indent}{line}"));
                }
                if let Some(keyed) = &binding.keyed
                    && let Some(key_prop) = &keyed.key_property
                {
                    patch_body.push(format!(
                        "{indent}{record_variable}.{key_prop} = {};",
                        keyed.key_expression
                    ));
                }
            }
            if guard_expr.is_some() {
                patch_body.push("}".to_owned());
            }
            start = end;
        }
        if matches!(renderer.kind, TemplateListKind::ItemKeyed { .. })
            && mentions_identifier(
                &patch_body[index_line_position..].join("\n"),
                &renderer.index_name,
            )
        {
            patch_body.insert(
                index_line_position,
                format!("const {} = {loop_index_variable};", renderer.index_name),
            );
        }
        let mut patch_parameters = vec![record_variable.to_owned(), value_name, index_name];
        if use_external_dirty {
            patch_parameters.push(ROW_DIRTY.to_owned());
            if self.has_overflow_sources() {
                patch_parameters.push(format!("{ROW_DIRTY}Overflow"));
            }
        }
        let mut patch_lines = vec![format!(
            "#{patch_method}({}) {{",
            patch_parameters.join(", ")
        )];
        if row_template.uses_self_alias {
            patch_lines.push("  const __naosSelf = this;".to_owned());
        }
        patch_lines.extend(patch_body.into_iter().map(|line| format!("  {line}")));
        patch_lines.push("}".to_owned());
        self.list_methods.push(patch_lines);
    }

    fn emit_list_row_template(
        &mut self,
        element: &TemplateElement,
        prefix: &str,
        record_variable: &str,
        renderer: &ListRenderer,
    ) -> CompilerResult<ListRowTemplate> {
        let row_key_raw = match (&renderer.r#virtual, &renderer.kind) {
            (None, TemplateListKind::ItemKeyed { key }) => Some(list_key_expression(key)),
            _ => None,
        };
        let mut build = ListRowBuild {
            prefix: prefix.to_owned(),
            record_variable: record_variable.to_owned(),
            item_name: renderer.item_name.clone(),
            index_name: renderer.index_name.clone(),
            row_key_raw,
            next_index: 0,
            prototype_ops: Vec::new(),
            nodes: Vec::new(),
            record_properties: Vec::new(),
            record_targets: BTreeSet::new(),
            bindings: Vec::new(),
            listeners: Vec::new(),
            refs: Vec::new(),
            guards: Vec::new(),
            uses_self_alias: false,
        };
        if matches!(
            element.tag_name.as_str(),
            "Show" | "Switch" | "Match" | "For" | "Index"
        ) {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                format!(
                    "A list row must be one element; wrap <{}> in an element that carries the key.",
                    element.tag_name
                ),
                DIAGNOSTIC_HINT_LISTS,
                element.span,
            ));
        }
        let root = self.emit_list_row_element(element, &mut build)?;
        build.nodes[root].needed = true;
        let mut walk_lines = Vec::new();
        list_row_walk(&build.nodes, root, &mut walk_lines);
        Ok(ListRowTemplate {
            root_variable: build.nodes[root].variable.clone(),
            prototype_ops: build.prototype_ops,
            walk_lines,
            record_properties: build.record_properties,
            uses_self_alias: build.uses_self_alias,
            bindings: build.bindings,
            listeners: build.listeners,
            refs: build.refs,
        })
    }

    /// A compiler-known child component receives its props through
    /// `setChildAttr()`: same attribute semantics as `setAttr()`, but an
    /// upgraded Naos child skips unchanged values and flushes once per parent
    /// update pass instead of once per attribute.
    fn child_component_attribute_update(
        &mut self,
        target: &str,
        target_key: &str,
        name: &str,
        prop: &str,
        expression: &str,
    ) -> String {
        self.uses_set_child_attr = true;
        if name == "disabled" || name == "value" {
            self.uses_set_child_prop = true;
        }
        dynamic_child_attribute_update(target, target_key, name, prop, expression)
    }

    /// Whether a dynamic attribute takes the batched child writer: on a
    /// compiler-known child component, or on a custom element written as a
    /// lowercase tag (#231). `setChildAttr()` detects Naos elements at runtime
    /// and writes a plain attribute on any other element. Enumerated keyword
    /// attributes, namespaced attributes and `native_only` writes (such as on
    /// an element with a spread) keep the native writers.
    fn uses_child_writer(
        &self,
        is_component_element: bool,
        element_tag: &str,
        attribute_name: &str,
        native_only: bool,
    ) -> bool {
        is_component_element
            || (!native_only
                && !self.foreign_attribute_owner
                && is_valid_custom_element_name(element_tag)
                && enumerated_boolean_keywords(attribute_name).is_none())
    }

    fn row_expression_deps(
        &self,
        expression: &str,
        item_name: &str,
        index_name: &str,
        ignore_keyed_selectors: bool,
    ) -> (bool, ReactiveDependencies) {
        let mut external_deps = if ignore_keyed_selectors {
            self.dependencies_for_expression_without_keyed_selectors(expression)
        } else {
            self.dependencies_for_expression(expression)
        };
        if let ReactiveDependencies::Known(ref mut sources) = external_deps {
            sources.remove(item_name);
            sources.remove(index_name);
        }
        let uses_row_local =
            expression_uses_any_identifier(expression, &[item_name, index_name], self.metadata)
                .unwrap_or(true);
        (uses_row_local, external_deps)
    }

    fn lower_row_expr(&self, expression: &str, build: &mut ListRowBuild) -> String {
        let row_shadowed = [build.item_name.as_str(), build.index_name.as_str()];
        let lowered = self.lower_expr(expression, &row_shadowed);
        build.uses_self_alias |= lowered.uses_self_alias;
        lowered.code
    }

    fn push_list_row_binding(
        &self,
        build: &mut ListRowBuild,
        expression: &str,
        write: ListRowWrite,
        follows_spread: bool,
    ) {
        let index = build.bindings.len();
        let cache_property = format!("v{index}");
        if let Some(initial) = write.initial_cache(!build.guards.is_empty()) {
            build
                .record_properties
                .push(format!("{cache_property}: {initial}"));
        }
        let (uses_row_local, external_deps) = if follows_spread {
            (true, ReactiveDependencies::Unknown)
        } else {
            self.row_expression_deps(expression, &build.item_name, &build.index_name, true)
        };
        let keyed = keyed_selector_use_for_expression(expression, &self.module.keyed_selectors)
            .map(|keyed_selector| {
                let raw_key = keyed_selector.key_expression;
                let matches_row_key = build.guards.is_empty()
                    && build
                        .row_key_raw
                        .as_deref()
                        .is_some_and(|row_key| row_key.trim() == raw_key.trim());
                let lowered_key = self.lower_row_expr(&raw_key, build);
                let key_property = if matches_row_key {
                    None
                } else {
                    let prop = format!("k{index}");
                    build.record_properties.push(format!("{prop}: undefined"));
                    Some(prop)
                };
                // Inside an inactive branch the key is not evaluated either.
                let key_expression = match build.guard() {
                    Some(guard) => format!("({guard}) ? ({lowered_key}) : undefined"),
                    None => lowered_key,
                };
                ListRowKeyedBinding {
                    selector_name: keyed_selector.selector_name,
                    key_expression,
                    key_property,
                }
            });
        build.push_binding(write, cache_property, keyed, uses_row_local, external_deps);
    }

    fn emit_list_row_element(
        &mut self,
        element: &TemplateElement,
        build: &mut ListRowBuild,
    ) -> CompilerResult<usize> {
        let index = build.next_index;
        build.next_index += 1;
        let variable = format!("{}Node{index}", build.prefix);
        let tag_name = self.element_tag_name(element)?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        let namespace = self.element_namespace(&tag_name, element);
        build
            .prototype_ops
            .push(self.create_dom_element(&tag_name, &variable, namespace));
        let node = build.nodes.len();
        build.nodes.push(ListRowNode {
            variable: variable.clone(),
            property: format!("n{index}"),
            children: Vec::new(),
            content: false,
            needed: false,
        });

        let mut follows_spread = false;
        self.foreign_attribute_owner = namespace != ElementNamespace::Html;
        for attribute in &element.attributes {
            self.emit_list_row_attribute(
                node,
                attribute,
                is_component_element,
                follows_spread,
                element,
                build,
            )?;
            if matches!(attribute, TemplateAttribute::Spread { .. }) {
                follows_spread = true;
            }
        }

        let parent_svg_text = self.svg_text;
        let parent_namespaces = self.enter_element_children(&tag_name, element, namespace);
        self.svg_text = self.svg_children
            && is_svg_text_content(&tag_name.to_ascii_lowercase(), parent_svg_text);
        let parent = if namespace == ElementNamespace::Html && tag_name == "template" {
            build.nodes[node].content = true;
            format!("{variable}.content")
        } else {
            variable
        };
        let children = element.children.iter().try_for_each(|child| {
            self.emit_list_row_child(node, &parent, child, element.span, build)
        });
        self.leave_element_children(parent_namespaces);
        self.svg_text = parent_svg_text;
        children?;
        Ok(node)
    }

    /// Emits one child of a row node, dispatching control flow the way
    /// `emit_child` does outside lists.
    fn emit_list_row_child(
        &mut self,
        node: usize,
        parent: &str,
        child: &TemplateChild,
        span: Option<DiagnosticSpan>,
        build: &mut ListRowBuild,
    ) -> CompilerResult<()> {
        match child {
            TemplateChild::Element(child_element) => match child_element.tag_name.as_str() {
                "Show" => self.emit_list_row_show(node, parent, child_element, build),
                "Switch" => self.emit_list_row_switch(node, parent, child_element, build),
                "Match" => Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                    "<Match> can only be used as a direct child of <Switch>.",
                    DIAGNOSTIC_HINT_SWITCH,
                    child_element.span,
                )),
                "For" | "Index" => Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                    "Nested dynamic lists are not supported in list row templates.",
                    DIAGNOSTIC_HINT_LISTS,
                    child_element.span,
                )),
                _ => {
                    let child_node = self.emit_list_row_element(child_element, build)?;
                    build.prototype_ops.push(DomOp::append_node(
                        parent,
                        &build.nodes[child_node].variable,
                    ));
                    build.nodes[node].children.push(child_node);
                    Ok(())
                }
            },
            TemplateChild::List(_) => Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "Nested dynamic lists are not supported in list row templates.",
                DIAGNOSTIC_HINT_LISTS,
                span,
            )),
            TemplateChild::Expression(expression) => {
                self.emit_list_row_expression(node, parent, expression, span, build)
            }
            TemplateChild::Text(text) => {
                if let Some(value) = jsx_text_literal(text) {
                    list_row_text_node(build, node, parent, &value);
                }
                Ok(())
            }
        }
    }

    fn emit_list_row_expression(
        &mut self,
        node: usize,
        parent: &str,
        expression: &str,
        span: Option<DiagnosticSpan>,
        build: &mut ListRowBuild,
    ) -> CompilerResult<()> {
        let trimmed = expression.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        validate_child_expression_with_metadata(trimmed, span, self.metadata)?;
        let text_node = list_row_text_node(build, node, parent, "");
        let target = list_row_target(build, text_node);
        let lowered = self.lower_row_expr(trimmed, build);
        let value = self.child_text(&lowered);
        self.push_list_row_binding(
            build,
            expression,
            ListRowWrite::Text { target, value },
            false,
        );
        Ok(())
    }

    /// `<Show>` inside a row: both branches are in the row prototype, and the
    /// bindings of each branch are evaluated only while it is active.
    fn emit_list_row_show(
        &mut self,
        parent_node: usize,
        parent: &str,
        element: &TemplateElement,
        build: &mut ListRowBuild,
    ) -> CompilerResult<()> {
        let when = required_expression_attribute(element, "when")?.to_owned();
        let (when_row_local, when_deps) =
            self.row_expression_deps(&when, &build.item_name, &build.index_name, false);
        let when_lowered = self.lower_row_expr(&when, build);
        let container = self.control_container();
        let show = list_row_control_node(build, parent_node, parent, container, Some("show"));
        let show_variable = build.nodes[show].variable.clone();
        let content = list_row_control_node(build, show, &show_variable, container, None);
        let fallback = list_row_control_node(build, show, &show_variable, container, None);
        let content_property = list_row_target(build, content);
        let fallback_property = list_row_target(build, fallback);
        let content_variable = build.nodes[content].variable.clone();
        let fallback_variable = build.nodes[fallback].variable.clone();
        let record = build.record_variable.clone();
        let active_property = format!("a{}", &build.nodes[show].property[1..]);
        build
            .record_properties
            .push(format!("{active_property}: false"));
        let active = format!("{record}.{active_property}");
        build.push_binding(
            ListRowWrite::Statement(format!(
                "{active} = Boolean({when_lowered}); {} {}",
                control_flow_visibility_update(
                    &format!("{record}.{content_property}"),
                    &active,
                    container,
                ),
                control_flow_visibility_update(
                    &format!("{record}.{fallback_property}"),
                    &format!("!{active}"),
                    container,
                ),
            )),
            String::new(),
            None,
            when_row_local,
            when_deps.clone(),
        );

        build
            .guards
            .push((active.clone(), when_row_local, when_deps.clone()));
        let content_result = element.children.iter().try_for_each(|child| {
            self.emit_list_row_child(content, &content_variable, child, element.span, build)
        });
        build.guards.pop();
        content_result?;

        let Some(attribute) = optional_attribute(element, "fallback") else {
            return Ok(());
        };
        let TemplateAttribute::Named { value, .. } = attribute else {
            return Err(unsupported_at(
                "Show fallback does not support JSX spread attributes.",
                element.span,
            ));
        };
        build
            .guards
            .push((format!("!{active}"), when_row_local, when_deps));
        let fallback_result = match value {
            AttributeValue::Expression(expression) => self.emit_list_row_expression(
                fallback,
                &fallback_variable,
                expression,
                element.span,
                build,
            ),
            AttributeValue::Element(fallback_element) => self.emit_list_row_child(
                fallback,
                &fallback_variable,
                &TemplateChild::Element(fallback_element.clone()),
                element.span,
                build,
            ),
            AttributeValue::Static(value) => {
                if let Some(value) = jsx_text_literal(value) {
                    list_row_text_node(build, fallback, &fallback_variable, &value);
                }
                Ok(())
            }
            AttributeValue::Boolean => Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                "Show fallback must have a value.",
                DIAGNOSTIC_HINT_SHOW,
                element.span,
            )),
            AttributeValue::EventHandler(_) => Err(unsupported_at(
                "Show fallback cannot be an event handler.",
                element.span,
            )),
        };
        build.guards.pop();
        fallback_result
    }

    /// `<Switch>` inside a row: the first matching branch is shown, and only
    /// its bindings are evaluated.
    fn emit_list_row_switch(
        &mut self,
        parent_node: usize,
        parent: &str,
        element: &TemplateElement,
        build: &mut ListRowBuild,
    ) -> CompilerResult<()> {
        let matches = parse_switch_matches(element)?;
        let container = self.control_container();
        let switch = list_row_control_node(build, parent_node, parent, container, Some("switch"));
        let switch_variable = build.nodes[switch].variable.clone();
        let branches = (0..matches.len())
            .map(|_| {
                let branch =
                    list_row_control_node(build, switch, &switch_variable, container, None);
                list_row_target(build, branch);
                branch
            })
            .collect::<Vec<_>>();
        let record = build.record_variable.clone();
        let selected_property = format!("s{}", &build.nodes[switch].property[1..]);
        build
            .record_properties
            .push(format!("{selected_property}: -1"));
        let selected = format!("{record}.{selected_property}");
        let mut statement = format!("{selected} = -1;");
        let mut switch_row_local = false;
        let mut switch_deps = ReactiveDependencies::Known(BTreeSet::new());
        for (match_index, switch_match) in matches.iter().enumerate() {
            let prefix = if match_index == 0 { " " } else { " else " };
            match &switch_match.when {
                Some(when) => {
                    let (rl, deps) =
                        self.row_expression_deps(when, &build.item_name, &build.index_name, false);
                    switch_row_local |= rl;
                    switch_deps = merge_dependencies(switch_deps, &deps);
                    let when_lowered = self.lower_row_expr(when, build);
                    statement.push_str(&format!(
                        "{prefix}if (Boolean({when_lowered})) {selected} = {match_index};"
                    ));
                }
                None => {
                    statement.push_str(&format!("{prefix}{selected} = {match_index};"));
                    break;
                }
            }
        }
        for (match_index, &branch) in branches.iter().enumerate() {
            statement.push(' ');
            statement.push_str(&control_flow_visibility_update(
                &format!("{record}.{}", build.nodes[branch].property),
                &format!("{selected} === {match_index}"),
                container,
            ));
        }
        build.push_binding(
            ListRowWrite::Statement(statement),
            String::new(),
            None,
            switch_row_local,
            switch_deps.clone(),
        );

        for (match_index, switch_match) in matches.iter().enumerate() {
            let branch = branches[match_index];
            let branch_variable = build.nodes[branch].variable.clone();
            build.guards.push((
                format!("{selected} === {match_index}"),
                switch_row_local,
                switch_deps.clone(),
            ));
            let result = switch_match.children.iter().try_for_each(|child| {
                self.emit_list_row_child(branch, &branch_variable, child, element.span, build)
            });
            build.guards.pop();
            result?;
        }
        Ok(())
    }

    fn emit_list_row_attribute(
        &mut self,
        node: usize,
        attribute: &TemplateAttribute,
        is_component_element: bool,
        follows_spread: bool,
        element: &TemplateElement,
        build: &mut ListRowBuild,
    ) -> CompilerResult<()> {
        let span = element.span;
        let variable = build.nodes[node].variable.clone();
        let node_index = build.nodes[node].property[1..].to_owned();
        let record = build.record_variable.clone();
        let (name, value) = match attribute {
            TemplateAttribute::Named { name, value } => (name, value),
            TemplateAttribute::Spread { expression } => {
                if is_component_element {
                    return Err(unsupported_at(
                        "JSX spread attributes are supported only on native elements.",
                        span,
                    ));
                }
                self.uses_spread_attributes = true;
                let spread_cache = format!("x{}", build.bindings.len());
                build
                    .record_properties
                    .push(format!("{spread_cache}: __naosSpreadCache()"));
                let target = list_row_target(build, node);
                let (uses_row_local, external_deps) =
                    self.row_expression_deps(expression, &build.item_name, &build.index_name, true);
                let lowered = self.lower_row_expr(expression, build);
                build.push_binding(
                    ListRowWrite::Statement(format!(
                        "__naosApplySpreadAttributes({record}.{target}, {record}.{spread_cache}, {lowered});"
                    )),
                    String::new(),
                    None,
                    uses_row_local,
                    external_deps,
                );
                return Ok(());
            }
        };
        if name == "key" {
            return Ok(());
        }
        if name == "ref" {
            let AttributeValue::Expression(expression) = value else {
                return Err(unsupported_at(
                    "A dynamic list row ref requires a callback expression.",
                    span,
                ));
            };
            if is_identifier(expression.trim()) {
                return Err(unsupported_at(
                    "Use an inline callback or an item's callback property for a dynamic list row ref; a single element variable cannot hold multiple rows.",
                    span,
                ));
            }
            self.row_ref_count += 1;
            let property = format!("r{node_index}");
            build.nodes[node].needed = true;
            build.record_properties.push(format!(
                "{property}: __naosCreateRowRef(this[__naosKernel], {variable})"
            ));
            let row_shadowed = [build.item_name.as_str(), build.index_name.as_str()];
            let lowered_ref = self.lower_expr(expression, &row_shadowed);
            self.update_uses_self_alias |= lowered_ref.uses_self_alias;
            build.refs.push(RowRefBinding {
                property,
                raw_expression: expression.clone(),
                expression: lowered_ref.code,
                guard: build.guard(),
            });
            return Ok(());
        }
        if let Some(event_name) = event_name_from_attribute(name) {
            let AttributeValue::EventHandler(event_handler) = value else {
                return Err(unsupported_at(
                    format!(
                        "Event attribute `{}` must use a braced handler expression.",
                        name
                    ),
                    span,
                ));
            };
            let dispose_property = format!("l{}", build.listeners.len());
            let delegated = !is_component_element
                && row_event_is_delegable(element, &event_name, event_handler, self.metadata);
            let target = if delegated {
                list_row_target(build, node)
            } else {
                build.nodes[node].needed = true;
                build
                    .record_properties
                    .push(format!("{dispose_property}: null"));
                variable
            };
            build.listeners.push(ListRowListener {
                delegated,
                target,
                dispose_property,
                event_name,
                handler_expression: event_handler.handler_expression.clone(),
                options_expression: event_handler.options_expression.clone(),
            });
            return Ok(());
        }

        if name == "style"
            && !is_component_element
            && matches!(value, AttributeValue::Expression(_))
        {
            let AttributeValue::Expression(expression) = value else {
                return Err(unsupported_at("Unreachable style value shape.", span));
            };
            self.uses_style_objects = true;
            let style_cache = format!("c{node_index}");
            build.record_properties.push(format!(
                "{style_cache}: {{ styles: new Set(), raw: false }}"
            ));
            let target = list_row_target(build, node);
            let lowered = self.lower_row_expr(expression, build);
            self.push_list_row_binding(
                build,
                expression,
                ListRowWrite::Statement(format!(
                    "__naosApplyStyleValue({record}.{target}, {record}.{style_cache}, ({lowered}));"
                )),
                follows_spread,
            );
            return Ok(());
        }

        let attribute_name = attribute_name_for_element(name, is_component_element);
        let namespace = self.attribute_namespace(&attribute_name);
        match value {
            AttributeValue::Boolean | AttributeValue::Static(_) => {
                let value = match value {
                    AttributeValue::Static(value) => format!("\"{}\"", escape_js_string(value)),
                    _ => "\"\"".to_owned(),
                };
                build.prototype_ops.push(DomOp::Attribute {
                    target: variable.clone(),
                    name: attribute_name.clone(),
                    value: value.clone(),
                    namespace,
                });
                if follows_spread {
                    let target = list_row_target(build, node);
                    build.push_binding(
                        ListRowWrite::Statement(set_attribute_statement(
                            &format!("{record}.{target}"),
                            &attribute_name,
                            &value,
                            namespace,
                        )),
                        String::new(),
                        None,
                        true,
                        ReactiveDependencies::Unknown,
                    );
                }
            }
            AttributeValue::Expression(expression) => {
                let target_property = list_row_target(build, node);
                let lowered = self.lower_row_expr(expression, build);
                let reapplied = attribute_name == "disabled"
                    || attribute_name == "value"
                    || (!is_component_element
                        && live_checkedness_property(&element.tag_name, &attribute_name))
                    || element
                        .attributes
                        .iter()
                        .any(|attribute| matches!(attribute, TemplateAttribute::Spread { .. }));
                let child_writer = self.uses_child_writer(
                    is_component_element,
                    &element.tag_name,
                    &attribute_name,
                    has_spread_attribute(element),
                );
                let write = if reapplied {
                    let target = format!("{record}.{target_property}");
                    ListRowWrite::Statement(if child_writer {
                        self.child_component_attribute_update(
                            &target,
                            &variable,
                            &attribute_name,
                            name,
                            &lowered,
                        )
                    } else {
                        dynamic_attribute_update(
                            &target,
                            &element.tag_name,
                            &attribute_name,
                            &lowered,
                            namespace,
                        )
                    })
                } else {
                    let initially_present = element_has_static_attribute(
                        element,
                        &attribute_name,
                        is_component_element,
                    );
                    if child_writer {
                        self.uses_set_child_attr = true;
                    }
                    ListRowWrite::Attribute {
                        target: target_property,
                        name: attribute_name.clone(),
                        prop: (child_writer && attribute_name != *name).then(|| name.clone()),
                        expression: lowered,
                        remove_false: !attribute_name.starts_with("aria-"),
                        initially_present,
                        child_component: child_writer,
                        namespace,
                    }
                };
                self.push_list_row_binding(build, expression, write, follows_spread);
            }
            AttributeValue::Element(_) => {
                return Err(unsupported_at(
                    "JSX element attribute values are supported only for Show fallback.",
                    span,
                ));
            }
            AttributeValue::EventHandler(_) => {
                return Err(unsupported_at(
                    "Event handlers must use an `on*` JSX attribute.",
                    span,
                ));
            }
        }
        Ok(())
    }

    /// Namespace of attribute `name` on the element whose attributes are
    /// being emitted, when it is one the HTML parser namespaces (#508).
    fn attribute_namespace(&self, name: &str) -> Option<&'static str> {
        self.foreign_attribute_owner
            .then(|| foreign_attribute_namespace(name))
            .flatten()
    }

    fn emit_ref_binding(
        &mut self,
        field_reference: &str,
        value: &AttributeValue,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let AttributeValue::Expression(expression) = value else {
            return Err(unsupported_at("JSX `ref` must use a braced value.", span));
        };
        let expression = expression.trim();
        if is_identifier(expression) {
            self.ref_lines
                .push(format!("this.#refs.{expression} = {field_reference};"));
            return Ok(());
        }
        if !is_ref_callback_expression(expression) {
            return Err(unsupported_at(
                "JSX `ref` supports an identifier variable or arrow-function callback.",
                span,
            ));
        }
        let (lowered, snapshots, uses_self) = self.lower_callback_body(expression, &[]);
        self.ref_uses_self_alias |= uses_self;
        if snapshots.is_empty() {
            self.ref_lines
                .push(format!("({lowered})({field_reference});"));
        } else {
            self.ref_lines.push("{".to_owned());
            for snap in snapshots {
                self.ref_lines.push(format!("  {snap}"));
            }
            self.ref_lines
                .push(format!("  ({lowered})({field_reference});"));
            self.ref_lines.push("}".to_owned());
        }
        Ok(())
    }

    fn element_tag_name(&self, element: &TemplateElement) -> CompilerResult<String> {
        component_element_tag_name(self.module, element)
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_attribute(
        &mut self,
        variable: &str,
        field_reference: &str,
        field_name: &str,
        attribute: &TemplateAttribute,
        element_tag: &str,
        is_component_element: bool,
        follows_spread: bool,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let (name, value) = match attribute {
            TemplateAttribute::Named { name, value } => (name, value),
            TemplateAttribute::Spread { expression } => {
                if is_component_element {
                    return Err(unsupported_at(
                        "JSX spread attributes are supported only on native elements.",
                        span,
                    ));
                }
                self.uses_spread_attributes = true;
                self.mark_field_read(field_name);
                let spread_field = format!("{field_name}Spread{}", self.spread_fields.len());
                self.spread_fields.push(spread_field.clone());
                let dependencies = self.dependencies_for_expression(expression);
                let lowered = self.lower_update_expr(expression);
                self.push_update_line(
                    format!(
                        "__naosApplySpreadAttributes({field_reference}, this.#{spread_field}, {lowered});"
                    ),
                    dependencies,
                );
                return Ok(());
            }
        };
        if name == "key" {
            return Ok(());
        }
        if name == "ref" {
            self.mark_field_read(field_name);
            self.emit_ref_binding(field_reference, value, span)?;
            return Ok(());
        }
        if let Some(event_name) = event_name_from_attribute(name) {
            let AttributeValue::EventHandler(event_handler) = value else {
                return Err(unsupported_at(
                    format!(
                        "Event attribute `{}` must use a braced handler expression.",
                        name
                    ),
                    span,
                ));
            };
            self.mark_field_read(field_name);
            let takes_signal = handler_takes_signal_with_metadata(
                &event_handler.handler_expression,
                self.metadata,
            );
            let captured = self
                .lowering_env
                .as_ref()
                .map_or_else(BTreeSet::new, |env| {
                    env.props_captured_by_nested_functions(
                        &event_handler.handler_expression,
                        &[],
                        true,
                    )
                });
            // An inline arrow function that cannot observe the signal is the
            // listener itself. Anything else is evaluated and called per event.
            if !takes_signal
                && captured.is_empty()
                && handler_is_arrow_function(&event_handler.handler_expression, self.metadata)
            {
                let lowered = self.lower_expr(event_handler.handler_expression.trim(), &[]);
                if !lowered.uses_self_alias {
                    let options = match &event_handler.options_expression {
                        Some(options) => format!(", {}", self.lower_expr(options, &[]).code),
                        None => String::new(),
                    };
                    self.listener_lines.push(format!(
                        "{field_reference}.addEventListener(\"{event_name}\", {}{options});",
                        lowered.code
                    ));
                    return Ok(());
                }
            }
            let raw_body = handler_body_with_metadata(
                &event_handler.handler_expression,
                takes_signal.then_some("__naosEventSignal"),
                self.metadata,
            );
            let shadowed: Vec<&str> = captured.iter().map(String::as_str).collect();
            let lowered_body = self.lower_expr(&raw_body, &shadowed);
            if takes_signal {
                self.uses_static_listen = true;
                self.listener_lines.push(format!(
                    "__naosListen(this[__naosKernel], {field_reference}, \"{event_name}\", (__naosEvent, __naosEventSignal) => {{"
                ));
            } else {
                // Static listeners live as long as the element; a handler that
                // cannot observe the invocation signal needs no runtime wrapper.
                self.listener_lines.push(format!(
                    "{field_reference}.addEventListener(\"{event_name}\", (__naosEvent) => {{"
                ));
            }
            if lowered_body.uses_self_alias {
                self.listener_lines
                    .push("  const __naosSelf = this;".to_owned());
            }
            if let Some(env) = self.lowering_env.as_ref() {
                for prop_name in &captured {
                    self.listener_lines.push(format!(
                        "  const {prop_name} = {};",
                        env.prop_read_expression(prop_name, "this")
                    ));
                }
            }
            // One entry, not one per line: re-indenting would rewrite
            // multi-line template literals inside the handler.
            self.listener_lines.push(format!("  {}", lowered_body.code));
            match &event_handler.options_expression {
                Some(options) => {
                    let lowered_options = self.lower_expr(options, &[]);
                    self.listener_lines
                        .push(format!("}}, {});", lowered_options.code));
                }
                None => self.listener_lines.push("});".to_owned()),
            }
            return Ok(());
        }

        if element_tag == "form"
            && name == "action"
            && !is_component_element
            && matches!(value, AttributeValue::Expression(_))
        {
            let AttributeValue::Expression(expression) = value else {
                return Err(unsupported_at("Unreachable form action shape.", span));
            };
            self.mark_field_read(field_name);
            // A braced form action dispatches at runtime: string values keep
            // native browser submission, Naos form actions (brand-checked via
            // Symbol.for so generated code needs no package import) enhance
            // the form, and anything else fails fast.
            //
            // The prerender writes a guard action (plus `method="post"` when
            // the author set no method) unless it can see a string value, so
            // a submit before upgrade sends no fields (#403). A string value
            // replaces the guard and drops that method again; a form action
            // keeps the guard, which blocks native submission whenever the
            // enhancement is not listening. Client-rendered forms get the
            // same attributes, so both paths end with the same DOM.
            let action_variable = format!("{field_name}FormAction");
            let guard = escape_js_string(FORM_ACTION_GUARD);
            let (drop_method, set_method) = if self.element_form_method_implicit {
                (
                    format!(" {field_reference}.removeAttribute(\"method\");"),
                    format!(" {field_reference}.setAttribute(\"method\", \"post\");"),
                )
            } else {
                (String::new(), String::new())
            };
            let lowered_action = self.lower_expr(expression, &[]);
            self.form_action_uses_self_alias |= lowered_action.uses_self_alias;
            self.form_enhancement_lines.push(format!(
                "const {action_variable} = ({});",
                lowered_action.code
            ));
            self.form_enhancement_lines.push(format!(
                "if (typeof {action_variable} === \"string\") {{ {field_reference}.setAttribute(\"action\", {action_variable});{drop_method} }}"
            ));
            self.form_enhancement_lines.push(format!(
                "else if ({action_variable} != null && {action_variable}[Symbol.for(\"naos.form.action\")] === true) {{ {field_reference}.setAttribute(\"action\", \"{guard}\");{set_method} __naosRegisterFormEnhancement(this[__naosKernel], () => {action_variable}.enhance({field_reference})); }}"
            ));
            self.form_enhancement_lines.push(
                "else { throw new Error(\"<form action={...}> requires a string URL or a Naos form action object.\"); }".to_owned(),
            );
            return Ok(());
        }

        if name == "style"
            && !is_component_element
            && matches!(value, AttributeValue::Expression(_))
        {
            let AttributeValue::Expression(expression) = value else {
                return Err(unsupported_at("Unreachable style value shape.", span));
            };
            self.mark_field_read(field_name);
            // An object literal with static keys applies each property
            // directly and writes only values that changed since the last pass.
            if !self.element_has_spread
                && let Some(entries) =
                    static_style_object_entries_with_metadata(expression, self.metadata)
            {
                self.uses_style_props = true;
                let dependencies = self.dependencies_for_expression(expression);
                let mut values = Vec::new();
                let mut writes = Vec::new();
                for (index, (property, value)) in entries.iter().enumerate() {
                    let local = format!("{field_name}_style{index}_value");
                    let cache = format!("{field_name}Style{index}");
                    self.style_value_fields.push(cache.clone());
                    let lowered_value = self.lower_update_expr(value);
                    values.push(format!("{local} = ({lowered_value})"));
                    writes.push(format!(
                        "this.#{cache} = __naosSetStyleProp({field_reference}, \"{}\", {local}, this.#{cache});",
                        escape_js_string(property)
                    ));
                }
                self.push_reorder_safe_update_line(
                    format!("const {}; {}", values.join(", "), writes.join(" ")),
                    dependencies,
                    field_name.to_owned(),
                );
                return Ok(());
            }
            // Braced style values dispatch at runtime: strings stay plain
            // attributes while objects apply per-property, which also covers
            // `--custom-property` names via style.setProperty().
            self.uses_style_objects = true;
            let style_cache = format!("{field_name}StyleCache");
            self.style_cache_fields.push(style_cache.clone());
            let dependencies = if follows_spread {
                ReactiveDependencies::Unknown
            } else {
                self.dependencies_for_expression(expression)
            };
            let lowered_style = self.lower_update_expr(expression);
            self.push_update_line(
                format!(
                    "__naosApplyStyleValue({field_reference}, this.#{style_cache}, ({lowered_style}));"
                ),
                dependencies,
            );
            return Ok(());
        }

        let attribute_name = attribute_name_for_element(name, is_component_element);
        let namespace = self.attribute_namespace(&attribute_name);
        match value {
            AttributeValue::Boolean | AttributeValue::Static(_) => {
                let value = match value {
                    AttributeValue::Static(value) => format!("\"{}\"", escape_js_string(value)),
                    _ => "\"\"".to_owned(),
                };
                self.mount_ops.push(DomOp::Attribute {
                    target: variable.to_owned(),
                    name: attribute_name.clone(),
                    value: value.clone(),
                    namespace,
                });
                if follows_spread {
                    self.mark_field_read(field_name);
                    self.push_update_line(
                        set_attribute_statement(
                            field_reference,
                            &attribute_name,
                            &value,
                            namespace,
                        ),
                        ReactiveDependencies::Unknown,
                    );
                }
            }
            AttributeValue::Expression(expression) => {
                self.mark_field_read(field_name);
                let dependencies = if follows_spread {
                    ReactiveDependencies::Unknown
                } else {
                    self.dependencies_for_expression(expression)
                };
                // Component attributes feed child props through
                // `setChildAttr()`, which already skips unchanged values. A
                // native binding that reruns on every flush skips writes that
                // would not change the attribute. The comparison reads the
                // live DOM, so external edits are still overwritten as before.
                // Spreads may rewrite the same attribute, so they keep plain
                // writes.
                // A custom element binding that reruns on every flush keeps
                // the diffed native write below, so a third-party element
                // does not observe the unchanged value each time.
                let child_writer = self.uses_child_writer(
                    is_component_element,
                    element_tag,
                    &attribute_name,
                    self.element_has_spread
                        || (!is_component_element && dependencies == ReactiveDependencies::Unknown),
                );
                let lowered_expr = self.lower_update_expr(expression);
                let line = if child_writer {
                    self.child_component_attribute_update(
                        field_reference,
                        field_name,
                        &attribute_name,
                        name,
                        &lowered_expr,
                    )
                } else {
                    let diffed = (dependencies == ReactiveDependencies::Unknown
                        && !self.element_has_spread)
                        .then(|| {
                            diffed_attribute_update(
                                field_reference,
                                field_name,
                                &attribute_name,
                                &lowered_expr,
                                namespace,
                            )
                        })
                        .flatten();
                    diffed.unwrap_or_else(|| {
                        dynamic_attribute_update(
                            field_reference,
                            element_tag,
                            &attribute_name,
                            &lowered_expr,
                            namespace,
                        )
                    })
                };
                if child_writer {
                    self.push_update_line(line, dependencies);
                } else {
                    self.push_reorder_safe_update_line(line, dependencies, field_name.to_owned());
                }
            }
            AttributeValue::Element(_) => {
                return Err(unsupported_at(
                    "JSX element attribute values are supported only for Show fallback.",
                    span,
                ));
            }
            AttributeValue::EventHandler(_) => {
                return Err(unsupported_at(
                    "Event handlers must use an `on*` JSX attribute.",
                    span,
                ));
            }
        }
        Ok(())
    }

    /// Emits the children of a text-only element (`<textarea>`, `<title>`,
    /// `<style>`, `<script>`, ...) as one text node. The HTML parser reads
    /// such content as a single text node, so the prerendered markup has no
    /// text markers there and hydration adopts the parent's text child.
    fn emit_text_only_children(
        &mut self,
        parent_variable: &str,
        parent_field: &str,
        children: &[TemplateChild],
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let mut parts = Vec::new();
        // The authored expressions, for dependency analysis.
        let mut expressions = Vec::new();
        let mut static_value = String::new();
        let mut is_static = true;
        for child in children {
            match child {
                TemplateChild::Text(text) => {
                    if let Some(value) = jsx_text_literal(text) {
                        parts.push(format!("\"{}\"", escape_js_string(&value)));
                        static_value.push_str(&value);
                    }
                }
                TemplateChild::Expression(expression) => {
                    let trimmed = expression.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    validate_child_expression_with_metadata(trimmed, span, self.metadata)?;
                    let lowered = self.lower_update_expr(trimmed);
                    let text = self.child_text(&lowered);
                    parts.push(text);
                    expressions.push(trimmed);
                    is_static = false;
                }
                TemplateChild::Element(_) | TemplateChild::List(_) => {}
            }
        }
        if parts.is_empty() {
            return Ok(());
        }
        let index = self.next_text_index;
        self.next_text_index += 1;
        let variable = format!("text{index}");
        let field = format!("text{index}");
        self.text_fields.push(field.clone());
        self.parent_text_fields
            .push((field.clone(), parent_field.to_owned()));
        if is_static {
            let literal = format!("\"{}\"", escape_js_string(&static_value));
            self.mount_ops.push(DomOp::text(&variable, &literal));
            self.mount_ops.push(DomOp::field(&field, &variable));
            self.mount_ops
                .push(DomOp::append_node(parent_variable, &variable));
            self.static_text_fields.push((field, literal));
            return Ok(());
        }
        let expression = parts.join(" + ");
        self.mount_ops.push(DomOp::text(&variable, "\"\""));
        self.mount_ops.push(DomOp::field(&field, &variable));
        self.mount_ops
            .push(DomOp::append_node(parent_variable, &variable));
        let dependencies = expressions
            .into_iter()
            .fold(ReactiveDependencies::Known(BTreeSet::new()), |acc, expr| {
                merge_dependencies(acc, &self.dependencies_for_expression(expr))
            });
        self.mark_field_read(&field);
        self.push_reorder_safe_update_line(
            dynamic_text_update(&field, &expression, &dependencies),
            dependencies,
            field,
        );
        Ok(())
    }

    fn emit_text(&mut self, parent_variable: &str, text: &str) {
        let Some(value) = jsx_text_literal(text) else {
            return;
        };
        let index = self.next_text_index;
        self.next_text_index += 1;
        let variable = format!("text{index}");
        let field = format!("text{index}");
        self.text_fields.push(field.clone());
        // JSX text is always literal: braces that reach it were written as
        // entities (`&#123;`) and must never be compiled as expressions. It
        // is created with its value at mount and needs no update step;
        // hydration re-asserts it once in case the server markup differs.
        let literal = format!("\"{}\"", escape_js_string(&value));
        self.mount_ops.push(DomOp::text(&variable, &literal));
        self.mount_ops.push(DomOp::field(&field, &variable));
        self.mount_ops
            .push(DomOp::append_node(parent_variable, &variable));
        self.static_text_fields.push((field, literal));
    }

    fn emit_expression(
        &mut self,
        parent_variable: &str,
        expression: &str,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let trimmed = expression.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        validate_child_expression_with_metadata(trimmed, span, self.metadata)?;
        let index = self.next_text_index;
        self.next_text_index += 1;
        let variable = format!("text{index}");
        let field = format!("text{index}");
        self.text_fields.push(field.clone());
        self.mount_ops.push(DomOp::text(&variable, "\"\""));
        self.mount_ops.push(DomOp::field(&field, &variable));
        self.mount_ops
            .push(DomOp::append_node(parent_variable, &variable));
        let dependencies = self.dependencies_for_expression(trimmed);
        let lowered = self.lower_update_expr(trimmed);
        let text = self.child_text(&lowered);
        self.mark_field_read(&field);
        self.push_reorder_safe_update_line(
            dynamic_text_update(&field, &text, &dependencies),
            dependencies,
            field,
        );
        Ok(())
    }
}

/// Formats static `event(name, options)` flags as a trailing JS argument.
fn event_options_argument(event: &EventDefinition) -> String {
    let flags = [
        ("bubbles", event.options.bubbles),
        ("cancelable", event.options.cancelable),
        ("composed", event.options.composed),
    ]
    .into_iter()
    .filter_map(|(name, value)| value.map(|value| format!("{name}: {value}")))
    .collect::<Vec<_>>();
    if flags.is_empty() {
        String::new()
    } else {
        format!(", {{ {} }}", flags.join(", "))
    }
}

/// Returns true if a list row template contains any custom element (imported
/// PascalCase component or hyphenated tag name), which requires building the
/// row prototype in an inert document so it does not upgrade prematurely (#533).
fn template_element_has_custom_elements(element: &TemplateElement) -> bool {
    let is_control_flow = matches!(
        element.tag_name.as_str(),
        "Show" | "Switch" | "Match" | "For" | "Index"
    );
    if !is_control_flow
        && (is_pascal_case_identifier(&element.tag_name) || element.tag_name.contains('-'))
    {
        return true;
    }
    for attribute in &element.attributes {
        if let TemplateAttribute::Named {
            value: AttributeValue::Element(child_el),
            ..
        } = attribute
            && template_element_has_custom_elements(child_el)
        {
            return true;
        }
    }
    element.children.iter().any(|child| match child {
        TemplateChild::Element(child_el) => template_element_has_custom_elements(child_el),
        TemplateChild::List(list) => template_element_has_custom_elements(&list.template),
        TemplateChild::Expression(_) | TemplateChild::Text(_) => false,
    })
}

/// Whether the element is or contains a radio button with a `checked` state or
/// a named `<details>` with an `open` state.
fn may_select_in_group(element: &TemplateElement) -> bool {
    let may_have = |expected: &str, value: Option<&str>| {
        element.attributes.iter().any(|attribute| match attribute {
            TemplateAttribute::Spread { .. } => true,
            TemplateAttribute::Named {
                name,
                value: actual,
            } => {
                name.to_ascii_lowercase().ends_with(expected)
                    && match (actual, value) {
                        (AttributeValue::Static(actual), Some(value)) => {
                            actual.eq_ignore_ascii_case(value)
                        }
                        _ => true,
                    }
            }
        })
    };
    let is_selectable = match element.tag_name.as_str() {
        "input" => may_have("type", Some("radio")) && may_have("checked", None),
        "details" => may_have("name", None) && may_have("open", None),
        _ => false,
    };
    if is_selectable {
        return true;
    }
    let in_attributes = element.attributes.iter().any(|attribute| {
        matches!(attribute, TemplateAttribute::Named { value: AttributeValue::Element(child), .. }
            if may_select_in_group(child))
    });
    in_attributes
        || element.children.iter().any(|child| match child {
            TemplateChild::Element(child) => may_select_in_group(child),
            TemplateChild::List(list) => may_select_in_group(&list.template),
            TemplateChild::Expression(_) | TemplateChild::Text(_) => false,
        })
}

fn merge_dependencies(
    left: ReactiveDependencies,
    right: &ReactiveDependencies,
) -> ReactiveDependencies {
    match (left, right) {
        (ReactiveDependencies::Known(mut sources), ReactiveDependencies::Known(more)) => {
            sources.extend(more.iter().cloned());
            ReactiveDependencies::Known(sources)
        }
        _ => ReactiveDependencies::Unknown,
    }
}

fn step_declares_locals(step: &UpdateStep) -> bool {
    step.lines.iter().any(|line| {
        let line = line.trim_start();
        ["const ", "let ", "var ", "function ", "class "]
            .iter()
            .any(|keyword| line.starts_with(keyword))
    })
}

fn list_key_expression(key: &TemplateListKey) -> String {
    match key {
        TemplateListKey::Expression(expression) => expression.clone(),
        TemplateListKey::Static(value) => format!("\"{}\"", escape_js_string(value)),
    }
}

fn collect_template_expressions<'a>(element: &'a TemplateElement, expressions: &mut Vec<&'a str>) {
    for attribute in &element.attributes {
        match attribute {
            TemplateAttribute::Spread { expression } => expressions.push(expression),
            TemplateAttribute::Named { value, .. } => match value {
                AttributeValue::Expression(expression) => expressions.push(expression),
                AttributeValue::Element(element) => {
                    collect_template_expressions(element, expressions);
                }
                AttributeValue::EventHandler(event_handler) => {
                    expressions.push(&event_handler.handler_expression);
                    if let Some(options) = &event_handler.options_expression {
                        expressions.push(options);
                    }
                }
                AttributeValue::Static(_) | AttributeValue::Boolean => {}
            },
        }
    }
    for child in &element.children {
        match child {
            TemplateChild::Element(element) => collect_template_expressions(element, expressions),
            TemplateChild::List(renderer) => {
                expressions.push(&renderer.each_expression);
                if let TemplateListKind::ItemKeyed {
                    key: TemplateListKey::Expression(key),
                } = &renderer.kind
                {
                    expressions.push(key);
                }
                if let Some(on_range_change) = renderer
                    .r#virtual
                    .as_ref()
                    .and_then(|config| config.on_range_change.as_deref())
                {
                    expressions.push(on_range_change);
                }
                collect_template_expressions(&renderer.template, expressions);
            }
            TemplateChild::Expression(expression) => expressions.push(expression),
            TemplateChild::Text(_) => {}
        }
    }
}

/// The `when` expressions of `<Show>` and `<Match>` elements in a template.
fn collect_control_flow_conditions<'a>(
    element: &'a TemplateElement,
    conditions: &mut Vec<&'a str>,
) {
    if matches!(element.tag_name.as_str(), "Show" | "Match") {
        for attribute in &element.attributes {
            if let TemplateAttribute::Named {
                name,
                value: AttributeValue::Expression(expression),
            } = attribute
                && name == "when"
            {
                conditions.push(expression);
            }
        }
    }
    for attribute in &element.attributes {
        if let TemplateAttribute::Named {
            value: AttributeValue::Element(child),
            ..
        } = attribute
        {
            collect_control_flow_conditions(child, conditions);
        }
    }
    for child in &element.children {
        if let TemplateChild::Element(child) = child {
            collect_control_flow_conditions(child, conditions);
        }
    }
}

fn list_row_binding_scope_lines(renderer: &ListRenderer, record_variable: &str) -> Vec<String> {
    let mut lines = Vec::new();
    match &renderer.kind {
        TemplateListKind::ItemKeyed { .. } => {
            lines.push(format!(
                "const {} = {record_variable}.value;",
                renderer.item_name
            ));
        }
        TemplateListKind::IndexKeyed => {
            lines.push(format!(
                "const {} = () => {record_variable}.value;",
                renderer.item_name
            ));
        }
    }
    lines.push(format!(
        "const {} = {record_variable}.index;",
        renderer.index_name
    ));
    lines
}

fn keyed_selector_use_for_expression(
    expression: &str,
    selectors: &[KeyedSelectorDefinition],
) -> Option<KeyedSelectorUse> {
    let mut uses = Vec::new();
    for selector in selectors {
        collect_keyed_selector_uses(expression, selector, &mut uses);
    }
    if uses.len() == 1 { uses.pop() } else { None }
}

fn collect_keyed_selector_uses(
    expression: &str,
    selector: &KeyedSelectorDefinition,
    uses: &mut Vec<KeyedSelectorUse>,
) {
    let mut offset = 0usize;
    while let Some(relative_index) = expression[offset..].find(&selector.local_name) {
        let index = offset + relative_index;
        let after_name = index + selector.local_name.len();
        let before = expression[..index].chars().next_back();
        let after = expression[after_name..].chars().next();
        if before.is_some_and(is_dependency_identifier_char)
            || after.is_some_and(is_dependency_identifier_char)
            || previous_non_whitespace(expression, index) == Some('.')
        {
            offset = after_name;
            continue;
        }

        let mut open = after_name;
        while open < expression.len() {
            let Some(ch) = expression[open..].chars().next() else {
                break;
            };
            if !ch.is_whitespace() {
                break;
            }
            open += ch.len_utf8();
        }
        if !expression[open..].starts_with('(') {
            offset = after_name;
            continue;
        }
        let Ok(close) = find_matching_delimiter(expression, open, '(', ')') else {
            offset = after_name;
            continue;
        };
        let arguments = split_top_level_commas(&expression[open + 1..close]);
        if arguments.len() == 1 {
            let key_expression = arguments[0].trim();
            if !key_expression.is_empty() {
                uses.push(KeyedSelectorUse {
                    selector_name: selector.local_name.clone(),
                    key_expression: key_expression.to_owned(),
                });
            }
        }
        offset = close + 1;
    }
}

fn is_dependency_identifier_char(ch: char) -> bool {
    ch == '_' || ch == '$' || ch.is_ascii_alphanumeric()
}

/// Whether `name` may occur in generated code as a whole identifier token.
/// Property names count too, which at worst passes one binding a method does not
/// need. A Unicode escape or a direct `eval()` can mean any name.
fn mentions_identifier(source: &str, name: &str) -> bool {
    source.contains("\\u") || has_identifier(source, "eval") || has_identifier(source, name)
}

fn has_identifier(source: &str, name: &str) -> bool {
    identifier_ends(source, name).next().is_some()
}

/// Where each occurrence of the identifier `name` in `source` ends.
fn identifier_ends(source: &str, name: &str) -> impl Iterator<Item = usize> {
    source.match_indices(name).filter_map(|(start, matched)| {
        let end = start + matched.len();
        let before = source[..start].chars().next_back();
        let after = source[end..].chars().next();
        (!before.is_some_and(is_dependency_identifier_char)
            && !after.is_some_and(is_dependency_identifier_char))
        .then_some(end)
    })
}

fn previous_non_whitespace(source: &str, index: usize) -> Option<char> {
    source[..index].chars().rev().find(|ch| !ch.is_whitespace())
}

struct DeclarativeShadowDomRenderer<'a> {
    module: &'a ComponentModule,
    metadata: Option<&'a AstMetadata>,
    context: StaticEvaluationContext,
    next_node_index: usize,
    next_text_index: usize,
    /// Whether children are parsed as SVG foreign content, where an HTML
    /// `<span>` marker would break out of the `<svg>`.
    svg_children: bool,
    /// Whether children are SVG text content (inside `<text>`).
    svg_text: bool,
    /// Whether an ancestor is `<math>`. The client builds no MathML, but the
    /// parser does, and which parts of the subtree it reads as MathML depends
    /// on integration points, ignored start tags and implicitly closed
    /// elements. Text-only content is always entity-escaped there, which is
    /// safe in every parsing context.
    in_math: bool,
    /// Whether an ancestor is `<select>`, where the parser drops most start
    /// tags, including raw-text elements other than `<script>`. A nested
    /// `<template>` resets it.
    in_select: bool,
    /// The fields the client looks up during hydration; only these get a
    /// marker. `None` marks every node and text.
    hydrated_fields: Option<BTreeSet<String>>,
}

impl<'a> DeclarativeShadowDomRenderer<'a> {
    fn new(
        module: &'a ComponentModule,
        metadata: Option<&'a AstMetadata>,
        props: BTreeMap<String, StaticValue>,
        inline_styles: BTreeMap<String, StaticValue>,
    ) -> CompilerResult<Self> {
        Ok(Self {
            module,
            metadata,
            context: StaticEvaluationContext::for_module(module, metadata, props, inline_styles)?,
            next_node_index: 0,
            next_text_index: 0,
            svg_children: false,
            svg_text: false,
            in_math: false,
            in_select: false,
            hydrated_fields: None,
        })
    }

    fn is_hydrated(&self, field: &str) -> bool {
        self.hydrated_fields
            .as_ref()
            .is_none_or(|fields| fields.contains(field))
    }

    fn render(
        &mut self,
        root: &TemplateElement,
    ) -> CompilerResult<DeclarativeShadowDomRenderResult> {
        let host_attributes = self.host_attributes();
        let template_html = if self.module.options.shadow {
            let mut template_html = if self.module.options.delegates_focus {
                String::from("<template shadowrootmode=\"open\" shadowrootdelegatesfocus>")
            } else {
                String::from("<template shadowrootmode=\"open\">")
            };
            for style in &self.module.options.styles {
                if let Some(StaticValue::String(css)) =
                    evaluate_expression_with_metadata(style, &self.context, self.metadata)
                {
                    // <style> is a raw-text element: the parser does not
                    // decode entities in it, so the CSS is written as-is and
                    // only a closing `</style` is neutralized. Tag with
                    // `data-naos-style` so `adoptStyles()` removes the inline
                    // copy right after attaching `adoptedStyleSheets` (#536).
                    write!(
                        template_html,
                        "<style data-naos-style>{}</style>",
                        escape_raw_text(&css, "style")
                    )
                    .map_err(format_error)?;
                }
            }
            template_html.push_str(&self.render_element(root, true)?);
            template_html.push_str("</template>");
            template_html
        } else {
            String::new()
        };

        let html = format!(
            "<{}{}>{}</{}>",
            self.module.tag_name, host_attributes, template_html, self.module.tag_name
        );

        Ok(DeclarativeShadowDomRenderResult {
            package: self.module.package.clone(),
            tag_name: self.module.tag_name.clone(),
            class_name: self.module.class_name.clone(),
            export_name: self.module.export_name.clone(),
            html,
            template_html,
            shadow: self.module.options.shadow,
            uses_declarative_shadow_dom: self.module.options.shadow,
        })
    }

    fn host_attributes(&self) -> String {
        let mut attributes = String::new();
        for prop in &self.module.props {
            if prop.kind == PropKind::Rich {
                continue;
            }
            let Some(value) = self.context.values.get(&prop.local_name) else {
                continue;
            };
            // An absent attribute leaves a boolean prop at its default, so a
            // false prop with a default that is not `false` is written as
            // `="false"` to hydrate as false (#287).
            if prop.kind == PropKind::Boolean && !value.is_truthy() {
                let defaults_to_false = prop.default_value.trim().is_empty()
                    // The client evaluates the default in module scope, so
                    // only a self-contained constant counts; prop and state
                    // names must not shadow it.
                    || evaluate_expression_with_metadata(
                        &prop.default_value,
                        &StaticEvaluationContext::default(),
                        self.metadata,
                    )
                    .is_some_and(|default_value| !default_value.is_truthy());
                if !defaults_to_false {
                    attributes.push(' ');
                    attributes.push_str(&prop.attribute_name);
                    attributes.push_str("=\"false\"");
                }
                continue;
            }
            push_serialized_dynamic_attribute(&mut attributes, &prop.attribute_name, value, false);
        }
        attributes
    }

    fn render_element(
        &mut self,
        element: &TemplateElement,
        is_root: bool,
    ) -> CompilerResult<String> {
        if element.tag_name == "Show" {
            return self.render_show_control(element);
        }
        if element.tag_name == "Switch" {
            return self.render_switch_control(element);
        }
        if element.tag_name == "Match" {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> can only be used as a direct child of <Switch>.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        if element.tag_name == "For" {
            return self.render_for_control();
        }
        if element.tag_name == "Index" {
            return self.render_index_control();
        }

        let field = self.next_node_field();
        let tag_name = self.element_tag_name(element)?;
        let is_component_element = is_pascal_case_identifier(&element.tag_name);
        // Child components and custom elements written through the child
        // writer get arrays and objects as properties on the client (#230).
        let rich_values_stay_client_side = is_component_element
            || (!self.svg_children
                && !self.in_math
                && is_valid_custom_element_name(&tag_name)
                && !has_spread_attribute(element));
        let mut output = String::new();
        write!(output, "<{tag_name}").map_err(format_error)?;
        if self.is_hydrated(&field) {
            write!(
                output,
                " data-naos-node=\"{}\"",
                escape_html_attribute(&field)
            )
            .map_err(format_error)?;
        }
        if is_root {
            output.push_str(" data-naos-root=\"\"");
        }
        for attribute in &element.attributes {
            if let Some(expression) = braced_form_action(element, attribute) {
                self.render_form_action(&mut output, element, expression);
                continue;
            }
            self.render_attribute(
                &mut output,
                attribute,
                &element.tag_name,
                is_component_element,
                rich_values_stay_client_side,
                element.span,
            )?;
        }
        output.push('>');
        let parent_svg = self.svg_children;
        let is_svg_element = parent_svg || is_svg_root(&tag_name);
        // Checked whatever namespace the renderer assumes: if that assumption
        // is wrong, the HTML parser's reading must still be safe.
        if tag_name.eq_ignore_ascii_case("plaintext") {
            return Err(unsupported_at(
                "<plaintext> cannot be prerendered: it turns the rest of the document into text.",
                element.span,
            ));
        }
        let lower_tag_name = tag_name.to_ascii_lowercase();
        if lower_tag_name == "template" {
            if self.svg_children || self.in_math {
                // A <template> parsed as foreign content can be popped by the
                // parser, and its end tag would then close an outer HTML
                // <template> early.
                return Err(unsupported_at(
                    "<template> cannot be prerendered inside <svg> or <math>.",
                    element.span,
                ));
            }
            validate_template_column_children(element)?;
        }
        if parent_svg && breaks_out_of_foreign_content(&lower_tag_name, element) {
            // The parser closes the <svg> (and any <math> inside it, which is
            // an SVG element there) before these tags and continues in HTML,
            // so everything after them would be parsed differently from how
            // it is rendered here (e.g. a <select> treated as SVG).
            return Err(unsupported_at(
                format!(
                    "<{tag_name}> cannot be prerendered inside <svg>; the HTML parser moves it out of the SVG."
                ),
                element.span,
            ));
        }
        if (parent_svg || self.in_math) && is_insertion_mode_reset_name(&lower_tag_name) {
            // SVG and MathML have no such elements, but parsers that match
            // them by name alone when resetting the insertion mode (parse5,
            // after a nested <template>) can switch to their mode and parse
            // later raw text as markup.
            return Err(unsupported_at(
                format!("<{tag_name}> cannot be prerendered inside <svg> or <math>."),
                element.span,
            ));
        }
        if !is_svg_element && is_void_html_element(&tag_name) {
            // Void elements have no end tag and cannot hold children: the
            // parser would read `</br>` as a second <br>.
            if has_significant_children(element) {
                return Err(unsupported_at(
                    format!("<{tag_name}> is a void element and cannot have children."),
                    element.span,
                ));
            }
            return Ok(output);
        }
        if self.in_select
            && text_only_element_kind(&tag_name, is_svg_element)
                .is_some_and(|kind| kind != TextOnlyKind::RawText("script"))
        {
            // Inside <select> the parser drops these start tags (or closes
            // the select), so raw content would be read as markup and the
            // hydration markers would not line up.
            return Err(unsupported_at(
                format!("<{tag_name}> cannot be prerendered inside <select>."),
                element.span,
            ));
        }
        let parent_math = self.in_math;
        let parent_select = self.in_select;
        let parent_svg_text = self.svg_text;
        // The parser matches these names case-insensitively, so the
        // namespace tracking does too.
        self.svg_children =
            is_svg_root(&tag_name) || (parent_svg && !is_svg_html_integration_point(&tag_name));
        self.svg_text = self.svg_children && is_svg_text_content(&lower_tag_name, parent_svg_text);
        self.in_math = parent_math || lower_tag_name == "math";
        // A nested <template> (always HTML here, see above) has its own
        // parsing context, so the <select> restrictions do not reach into
        // its contents.
        self.in_select = if lower_tag_name == "template" {
            false
        } else {
            // Set even when the renderer assumes SVG, so a wrong assumption
            // can't skip the <select> restrictions.
            parent_select || lower_tag_name == "select"
        };
        let rendered = self.render_element_children(element, &tag_name, is_svg_element);
        self.svg_children = parent_svg;
        self.svg_text = parent_svg_text;
        self.in_math = parent_math;
        self.in_select = parent_select;
        output.push_str(&rendered?);
        write!(output, "</{tag_name}>").map_err(format_error)?;
        Ok(output)
    }

    fn render_element_children(
        &mut self,
        element: &TemplateElement,
        tag_name: &str,
        is_svg_element: bool,
    ) -> CompilerResult<String> {
        if let Some(kind) = text_only_element_kind(tag_name, is_svg_element) {
            if children_are_text_only(&element.children) {
                return self.render_text_only_children(element, kind);
            }
            if kind != TextOnlyKind::ForeignText {
                // The HTML parser reads everything up to the end tag as text,
                // so nested elements cannot be prerendered.
                return Err(unsupported_at(
                    format!(
                        "<{tag_name}> content is parsed as text; it can only contain text and expressions."
                    ),
                    element.span,
                ));
            }
        }
        let mut output = String::new();
        if sole_list_child(element).is_some() {
            // The client renders the rows straight into this element; keep
            // the list's node field so later markers stay aligned.
            self.next_node_field();
        } else {
            for child in &element.children {
                output.push_str(&self.render_child(child, element.span)?);
            }
        }
        Ok(output)
    }

    /// Writes the children of an RCDATA, raw-text or SVG `<style>`/`<script>`
    /// element as one unmarked text node. Marker elements would be parsed as
    /// text there; the client hydrates the text through the parent element.
    fn render_text_only_children(
        &mut self,
        element: &TemplateElement,
        kind: TextOnlyKind,
    ) -> CompilerResult<String> {
        let mut value = String::new();
        let mut significant = false;
        for child in &element.children {
            match child {
                TemplateChild::Text(text) => {
                    if let Some(text) = jsx_text_literal(text) {
                        value.push_str(&text);
                        significant = true;
                    }
                }
                TemplateChild::Expression(expression) => {
                    let trimmed = expression.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    validate_child_expression_with_metadata(trimmed, element.span, self.metadata)?;
                    if let Some(result) =
                        evaluate_expression_with_metadata(trimmed, &self.context, self.metadata)
                    {
                        value.push_str(&result.to_child_text());
                    }
                    significant = true;
                }
                TemplateChild::Element(_) | TemplateChild::List(_) => {}
            }
        }
        if !significant {
            return Ok(String::new());
        }
        // Keep the text field numbering aligned with the client.
        self.next_text_field();
        if self.in_math {
            // Inside <math> the element may be MathML foreign content, where
            // markup in unescaped text would be parsed as elements.
            return Ok(escape_html_text(&value));
        }
        Ok(match kind {
            TextOnlyKind::RawText(tag_name) => escape_raw_text(&value, tag_name),
            TextOnlyKind::Escaped(tag_name) => {
                let escaped = escape_html_text(&value);
                // The parser drops one newline (after CRLF normalization)
                // right after `<textarea>`.
                if tag_name == "textarea" && value.starts_with(['\n', '\r']) {
                    format!("\n{escaped}")
                } else {
                    escaped
                }
            }
            TextOnlyKind::ForeignText => escape_html_text(&value),
        })
    }

    fn render_child(
        &mut self,
        child: &TemplateChild,
        parent_span: Option<DiagnosticSpan>,
    ) -> CompilerResult<String> {
        match child {
            TemplateChild::Element(element) => self.render_element(element, false),
            TemplateChild::List(_) => self.render_list_control(),
            TemplateChild::Expression(expression) => {
                self.render_expression_text(expression, parent_span)
            }
            TemplateChild::Text(text) => Ok(self.render_text(text)),
        }
    }

    fn render_attribute(
        &self,
        output: &mut String,
        attribute: &TemplateAttribute,
        tag_name: &str,
        is_component_element: bool,
        rich_values_stay_client_side: bool,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<()> {
        let TemplateAttribute::Named { name, value } = attribute else {
            if is_component_element {
                return Err(unsupported_at(
                    "JSX spread attributes are supported only on native elements.",
                    span,
                ));
            }
            return Ok(());
        };
        if name == "key" {
            return Ok(());
        }
        if name == "ref" {
            return Ok(());
        }
        if event_name_from_attribute(name).is_some() {
            return Ok(());
        }

        let attribute_name = attribute_name_for_element(name, is_component_element);
        match value {
            AttributeValue::Boolean => {
                write!(output, " {attribute_name}").map_err(format_error)?;
            }
            AttributeValue::Static(value) => {
                write!(
                    output,
                    " {attribute_name}=\"{}\"",
                    escape_html_attribute(value)
                )
                .map_err(format_error)?;
            }
            AttributeValue::Expression(expression) => {
                if let Some(value) =
                    evaluate_expression_with_metadata(expression, &self.context, self.metadata)
                {
                    // An array or object is a rich prop, which no attribute
                    // carries; the client's first update after hydration
                    // assigns it as a property (#230).
                    // A custom element's `style` object and enumerated
                    // keyword attributes keep their native writers.
                    if rich_values_stay_client_side
                        && (is_component_element
                            || (attribute_name != "style"
                                && enumerated_boolean_keywords(&attribute_name).is_none()))
                        && matches!(value, StaticValue::Array(_) | StaticValue::Object(_))
                    {
                        return Ok(());
                    }
                    if is_component_element {
                        push_serialized_dynamic_attribute(output, &attribute_name, &value, false);
                    } else if live_checkedness_property(tag_name, &attribute_name) {
                        // Truthiness, like the client's `Boolean()` write.
                        push_serialized_dynamic_attribute(output, &attribute_name, &value, true);
                    } else {
                        push_native_element_attribute(output, &attribute_name, &value);
                    }
                }
            }
            AttributeValue::Element(_) => {
                return Err(unsupported_at(
                    "JSX element attribute values are supported only for Show fallback.",
                    span,
                ));
            }
            AttributeValue::EventHandler(_) => return Ok(()),
        }
        Ok(())
    }

    /// Writes `<form action={...}>`. Only a string is a URL the browser may
    /// submit to; anything else (a Naos form action, a value known only at
    /// runtime) gets the guard action, so a submit before the client upgrades
    /// the form sends nothing instead of a GET with every field in the URL of
    /// the current page (#403). `method="post"` backs the guard up where the
    /// author left the method to the compiler, for HTML that loses the
    /// `javascript:` URL on the way (sanitizers strip them).
    ///
    /// The value is evaluated without props or state: `#initializeFormActions()`
    /// reads it in module scope, so a prop or state of the same name must not
    /// decide the prerendered action.
    fn render_form_action(&self, output: &mut String, element: &TemplateElement, expression: &str) {
        if let Some(value @ StaticValue::String(_)) = evaluate_expression_with_metadata(
            expression,
            &StaticEvaluationContext::default(),
            self.metadata,
        ) {
            push_native_element_attribute(output, "action", &value);
            return;
        }
        write!(
            output,
            " action=\"{}\"",
            escape_html_attribute(FORM_ACTION_GUARD)
        )
        .expect("writing to a String cannot fail");
        if form_method_is_implicit(element) {
            output.push_str(" method=\"post\"");
        }
    }

    fn render_text(&mut self, text: &str) -> String {
        jsx_text_literal(text)
            .map(|value| self.text_marker(&value))
            .unwrap_or_default()
    }

    fn render_expression_text(
        &mut self,
        expression: &str,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<String> {
        let trimmed = expression.trim();
        if trimmed.is_empty() {
            return Ok(String::new());
        }
        validate_child_expression_with_metadata(trimmed, span, self.metadata)?;
        let value = evaluate_expression_with_metadata(trimmed, &self.context, self.metadata)
            .map(|value| value.to_child_text())
            .unwrap_or_default();
        Ok(self.text_marker(&value))
    }

    fn render_show_control(&mut self, element: &TemplateElement) -> CompilerResult<String> {
        let when = required_expression_attribute(element, "when")?;
        // Any static value decides, with the client's `Boolean(when)`. A
        // condition the prerender cannot evaluate shows neither branch until
        // hydration decides, instead of both at once (#372).
        let is_visible = evaluate_expression_with_metadata(when, &self.context, self.metadata)
            .map(|value| value.is_truthy());
        let container_field = self.next_node_field();
        let content_field = format!("{container_field}Content");
        let fallback_field = format!("{container_field}Fallback");
        let content_hidden = is_visible != Some(true);
        let fallback_hidden = is_visible != Some(false);
        let container = self.control_container();
        let mut output = container.dsd_container_start(
            "show",
            &container_field,
            self.is_hydrated(&container_field),
        );
        output.push_str(&container.dsd_branch_start(&content_field, content_hidden));
        for child in &element.children {
            output.push_str(&self.render_child(child, element.span)?);
        }
        output.push_str(&container.dsd_end());
        output.push_str(&container.dsd_branch_start(&fallback_field, fallback_hidden));
        if let Some(fallback) = optional_attribute(element, "fallback") {
            output.push_str(&self.render_show_fallback(fallback, element.span)?);
        }
        output.push_str(&container.dsd_end());
        output.push_str(&container.dsd_end());
        Ok(output)
    }

    fn render_show_fallback(
        &mut self,
        attribute: &TemplateAttribute,
        span: Option<DiagnosticSpan>,
    ) -> CompilerResult<String> {
        let TemplateAttribute::Named { value, .. } = attribute else {
            return Err(unsupported_at(
                "Show fallback does not support JSX spread attributes.",
                span,
            ));
        };
        match value {
            AttributeValue::Expression(expression) => {
                let trimmed = expression.trim();
                self.render_expression_text(trimmed, span)
            }
            AttributeValue::Element(fallback) => self.render_element(fallback, false),
            // Mirrors the client, which emits a static fallback as JSX text.
            AttributeValue::Static(value) => Ok(self.render_text(value)),
            AttributeValue::Boolean => Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                "Show fallback must have a value.",
                DIAGNOSTIC_HINT_SHOW,
                span,
            )),
            AttributeValue::EventHandler(_) => Err(unsupported_at(
                "Show fallback cannot be an event handler.",
                span,
            )),
        }
    }

    fn render_switch_control(&mut self, element: &TemplateElement) -> CompilerResult<String> {
        let matches = parse_switch_matches(element)?;
        let container_field = self.next_node_field();
        let container = self.control_container();
        let mut output = container.dsd_container_start(
            "switch",
            &container_field,
            self.is_hydrated(&container_field),
        );

        // The first truthy `when` wins, like the client's `Boolean(when)`. A
        // condition the prerender cannot evaluate leaves it and every later
        // branch hidden until hydration decides, instead of showing several
        // branches at once (#372, #235).
        let mut decided = false;
        for (match_index, switch_match) in matches.iter().enumerate() {
            let branch_field = format!("{container_field}Match{match_index}");
            let is_visible = if decided {
                false
            } else if let Some(when) = &switch_match.when {
                match evaluate_expression_with_metadata(when, &self.context, self.metadata)
                    .map(|value| value.is_truthy())
                {
                    Some(true) => {
                        decided = true;
                        true
                    }
                    Some(false) => false,
                    None => {
                        decided = true;
                        false
                    }
                }
            } else {
                decided = true;
                true
            };
            output.push_str(&container.dsd_branch_start(&branch_field, !is_visible));
            for child in &switch_match.children {
                output.push_str(&self.render_child(child, element.span)?);
            }
            output.push_str(&container.dsd_end());
        }

        output.push_str(&container.dsd_end());
        Ok(output)
    }

    fn render_for_control(&mut self) -> CompilerResult<String> {
        self.render_list_control()
    }

    fn render_index_control(&mut self) -> CompilerResult<String> {
        self.render_list_control()
    }

    fn render_list_control(&mut self) -> CompilerResult<String> {
        let field = self.next_node_field();
        let container = self.control_container();
        Ok(format!(
            "{}{}",
            container.dsd_container_start("for", &field, self.is_hydrated(&field)),
            container.dsd_end()
        ))
    }

    fn control_container(&self) -> ControlContainer {
        ControlContainer::new(self.svg_children, self.svg_text)
    }

    fn text_marker(&mut self, value: &str) -> String {
        let field = self.next_text_field();
        if !self.is_hydrated(&field) {
            // Text the client never updates needs no marker; the parser
            // builds the same text node the client mounts.
            return escape_html_text(value);
        }
        // Comment boundaries keep dynamic text wrapper-free in HTML, SVG and
        // MathML, separate adjacent dynamic text nodes and preserve empty text
        // slots; hydration adopts or creates the text node and strips both
        // comments (#452).
        format!("<!--naos:{field}-->{}<!--/-->", escape_html_text(value))
    }

    fn next_node_field(&mut self) -> String {
        let index = self.next_node_index;
        self.next_node_index += 1;
        format!("node{index}")
    }

    fn next_text_field(&mut self) -> String {
        let index = self.next_text_index;
        self.next_text_index += 1;
        format!("text{index}")
    }

    fn element_tag_name(&self, element: &TemplateElement) -> CompilerResult<String> {
        component_element_tag_name(self.module, element)
    }
}

#[derive(Debug, Clone, Default)]
struct StaticEvaluationContext {
    values: BTreeMap<String, StaticValue>,
}

impl StaticEvaluationContext {
    fn for_module(
        module: &ComponentModule,
        metadata: Option<&AstMetadata>,
        props: BTreeMap<String, StaticValue>,
        inline_styles: BTreeMap<String, StaticValue>,
    ) -> CompilerResult<Self> {
        let mut context = Self::default();
        context.values.extend(inline_styles);
        for prop in &module.props {
            let default_value =
                evaluate_expression_with_metadata(&prop.default_value, &context, metadata)
                    .unwrap_or_else(|| fallback_static_value_for_prop(prop));
            let value = props
                .get(&prop.prop_name)
                .or_else(|| props.get(&prop.attribute_name))
                .or_else(|| props.get(&prop.local_name))
                // `null` keeps the default, as it does on the client (#287);
                // only a rich prop takes `null` as its value.
                .filter(|value| prop.kind == PropKind::Rich || **value != StaticValue::Null)
                .cloned()
                .unwrap_or(default_value);
            context.values.insert(prop.local_name.clone(), value);
        }
        for state in &module.states {
            if let Some(value) =
                evaluate_expression_with_metadata(&state.initial_value, &context, metadata)
            {
                context.values.insert(state.local_name.clone(), value);
            }
        }
        Ok(context)
    }
}

fn parse_prerender_props(
    props_json: Option<&str>,
) -> CompilerResult<BTreeMap<String, StaticValue>> {
    let Some(props_json) = props_json.filter(|value| !value.trim().is_empty()) else {
        return Ok(BTreeMap::new());
    };
    let value: StaticValue = serde_json::from_str(props_json)
        .map_err(|source| dsd_input(format!("DSD prerender props must be valid JSON: {source}")))?;
    let StaticValue::Object(props) = value else {
        return Err(dsd_input("DSD prerender props must be a JSON object."));
    };
    Ok(props.into_iter().collect())
}

fn parse_inline_styles(
    inline_styles_json: Option<&str>,
) -> CompilerResult<BTreeMap<String, StaticValue>> {
    let Some(inline_styles_json) = inline_styles_json.filter(|value| !value.trim().is_empty())
    else {
        return Ok(BTreeMap::new());
    };
    let value: JsonValue = serde_json::from_str(inline_styles_json)
        .map_err(|source| dsd_input(format!("DSD inline styles must be valid JSON: {source}")))?;
    let JsonValue::Object(styles) = value else {
        return Err(dsd_input("DSD inline styles must be a JSON object."));
    };
    let mut output = BTreeMap::new();
    for (key, value) in styles {
        let JsonValue::String(css) = value else {
            return Err(dsd_input(
                "DSD inline style values must be strings keyed by local import name.",
            ));
        };
        output.insert(key, StaticValue::String(css));
    }
    Ok(output)
}

fn fallback_static_value_for_prop(prop: &PropDefinition) -> StaticValue {
    match prop.kind {
        PropKind::String => StaticValue::String(String::new()),
        PropKind::Boolean => StaticValue::Bool(false),
        PropKind::Number => StaticValue::Number(0.0),
        PropKind::Rich => StaticValue::Null,
    }
}

fn push_serialized_dynamic_attribute(
    output: &mut String,
    name: &str,
    value: &StaticValue,
    force_boolean: bool,
) {
    if name == "disabled" || force_boolean {
        if value.is_truthy() {
            output.push(' ');
            output.push_str(name);
        }
        return;
    }
    if matches!(value, StaticValue::Null)
        || (!name.starts_with("aria-") && value == &StaticValue::Bool(false))
    {
        return;
    }
    output.push(' ');
    output.push_str(name);
    output.push_str("=\"");
    output.push_str(&escape_html_attribute(&value.to_text()));
    output.push('"');
}

/// The tag of a template element: a PascalCase name must be a Naos component
/// imported from a `.wc` module. Anything else would become an undefined
/// custom element that renders nothing.
fn component_element_tag_name(
    module: &ComponentModule,
    element: &TemplateElement,
) -> CompilerResult<String> {
    let tag_name = element.tag_name.as_str();
    if !is_pascal_case_identifier(tag_name) {
        return Ok(tag_name.to_owned());
    }
    let Some(component_import) = module
        .component_imports
        .iter()
        .find(|component_import| component_import.local_name == tag_name)
    else {
        return Err(unsupported_at(
            format!(
                "<{tag_name}> is not an imported Naos component. Import it from its `.wc` module, or use a lowercase custom element tag."
            ),
            element.span,
        ));
    };
    custom_element_tag_for_component(&component_import.imported_name, &module.package)
}

/// A bound attribute of a native element, written the way the client's
/// update writes it.
fn push_native_element_attribute(output: &mut String, name: &str, value: &StaticValue) {
    if name == "style" {
        match value {
            // The client applies an object per property (`applyStyleValue()`).
            StaticValue::Object(properties) => {
                let css = style_object_css(properties);
                if !css.is_empty() {
                    write!(output, " style=\"{}\"", escape_html_attribute(&css))
                        .expect("writing to a String cannot fail");
                }
                return;
            }
            // An array applies its indices as properties, which sets nothing.
            StaticValue::Array(_) => return,
            _ => {}
        }
    }
    if let (StaticValue::Bool(flag), Some((on, off))) = (value, enumerated_boolean_keywords(name)) {
        write!(output, " {name}=\"{}\"", if *flag { on } else { off })
            .expect("writing to a String cannot fail");
        return;
    }
    push_serialized_dynamic_attribute(output, name, value, false);
}

/// Enumerated attributes whose keywords include a "yes" and a "no" state.
/// `false` is one of their values, not an absent boolean attribute, so the
/// client writes the matching keyword instead of removing the attribute
/// (which would fall back to the element's default, such as spellchecking).
fn enumerated_boolean_keywords(name: &str) -> Option<(&'static str, &'static str)> {
    let name = name.to_ascii_lowercase();
    match name.as_str() {
        "spellcheck" | "draggable" | "contenteditable" | "writingsuggestions" => {
            Some(("true", "false"))
        }
        "translate" => Some(("yes", "no")),
        "autocorrect" => Some(("on", "off")),
        _ => None,
    }
}

/// The value of a bound attribute. An enumerated attribute maps `true` and
/// `false` to its keywords first (see [`enumerated_boolean_keywords`]); other
/// values pass through unchanged.
fn attribute_value(name: &str, expression: &str) -> String {
    match enumerated_boolean_keywords(name) {
        Some((on, off)) => format!("__naosAttrKeyword({expression}, \"{on}\", \"{off}\")"),
        None => expression.to_owned(),
    }
}

/// The declarations of a style object as `style` attribute text. Like
/// `applyStyleValue()`, `null` and `false` skip a property.
fn style_object_css(properties: &[(String, StaticValue)]) -> String {
    let mut css = String::new();
    for (property, value) in properties {
        if matches!(value, StaticValue::Null | StaticValue::Bool(false)) {
            continue;
        }
        let Some(name) = css_property_name(property) else {
            continue;
        };
        let text = value.to_text();
        if !is_inert_css_value(&text) {
            continue;
        }
        if !css.is_empty() {
            css.push_str("; ");
        }
        css.push_str(&name);
        css.push_str(": ");
        css.push_str(&text);
    }
    css
}

/// The CSS property a style key names on the client, which assigns
/// `element.style[key]` (or calls `setProperty()` for `--custom` names).
/// CSSOM accepts camelCase (`marginTop`, `webkitTransform`) and dashed
/// (`margin-top`) keys. Any other key is skipped.
fn css_property_name(key: &str) -> Option<String> {
    if let Some(name) = key.strip_prefix("--") {
        let valid = !name.is_empty()
            && name
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'));
        return valid.then(|| key.to_owned());
    }
    if key == "cssFloat" {
        return Some("float".to_owned());
    }
    if key.contains('-') {
        let valid = key
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-');
        return valid.then(|| key.to_owned());
    }
    if key.is_empty() || !key.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        return None;
    }
    let mut name = String::with_capacity(key.len() + 4);
    if key.starts_with("webkit") {
        name.push('-');
    }
    for ch in key.chars() {
        if ch.is_ascii_uppercase() {
            name.push('-');
            name.push(ch.to_ascii_lowercase());
        } else {
            name.push(ch);
        }
    }
    Some(name)
}

/// Whether a style value stays inside its own declaration. The client assigns
/// each property separately, so its value can never add declarations. In
/// attribute text, a `;`, a block, a comment, `!important`, an escape, or an
/// unclosed string, function or bracket could, so such values are left to
/// the client. An unquoted `url(` follows its own token rules: a quote or `(`
/// inside it, or anything but `)` after whitespace, makes a bad URL that the
/// CSS parser reads past its `)`. Whether `url(` starts a URL at all depends
/// on what precedes it (`#url(` and `@url(` don't), so every `url(` must be
/// safe both ways: a quoted argument, or one without quotes, parentheses or
/// brackets, which ends at its `)` either way.
fn is_inert_css_value(value: &str) -> bool {
    if value.trim().is_empty() || value.contains("/*") {
        return false;
    }
    let chars: Vec<char> = value.chars().collect();
    let forbidden = |ch: char| ch.is_control() || matches!(ch, ';' | '{' | '}' | '\\' | '!');
    let mut quote: Option<char> = None;
    let mut closers: Vec<char> = Vec::new();
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if forbidden(ch) {
            return false;
        }
        if let Some(open) = quote {
            if ch == open {
                quote = None;
            }
            index += 1;
            continue;
        }
        match ch {
            '"' | '\'' => quote = Some(ch),
            '(' if ends_with_url_name(&chars[..index]) => {
                let mut next = index + 1;
                while chars.get(next).is_some_and(|ch| is_css_space(*ch)) {
                    next += 1;
                }
                if chars.get(next).is_some_and(|ch| matches!(ch, '"' | '\'')) {
                    // `url("...")` is a function with a string argument, and
                    // `#url("...")` a block holding a string.
                    closers.push(')');
                } else {
                    let Some(close) = unquoted_url_end(&chars, next, forbidden) else {
                        return false;
                    };
                    index = close + 1;
                    continue;
                }
            }
            '(' => closers.push(')'),
            '[' => closers.push(']'),
            ')' | ']' if closers.pop() != Some(ch) => return false,
            _ => {}
        }
        index += 1;
    }
    quote.is_none() && closers.is_empty()
}

/// CSS whitespace (CSS Syntax 3, section 4.2) that can reach this check: tab,
/// newline, form feed and carriage return are rejected as control characters
/// first. Other Unicode spaces such as U+00A0 are not CSS whitespace; inside an
/// unquoted URL they are part of the URL.
fn is_css_space(ch: char) -> bool {
    ch == ' '
}

/// Whether the text before a `(` ends in `url` (ASCII case-insensitive), so
/// the CSS tokenizer may read an unquoted URL there. What comes before `url`
/// is not checked on purpose; see [`is_inert_css_value`].
fn ends_with_url_name(before: &[char]) -> bool {
    before.len() >= 3
        && before[before.len() - 3..]
            .iter()
            .zip("url".chars())
            .all(|(ch, expected)| ch.to_ascii_lowercase() == expected)
}

/// The index of the `)` that ends an unquoted URL starting at `start`, or
/// `None` when the URL would be a bad URL token, is not closed, or holds a
/// bracket that would leave a plain `(` block open.
fn unquoted_url_end(
    chars: &[char],
    start: usize,
    forbidden: impl Fn(char) -> bool,
) -> Option<usize> {
    let mut index = start;
    while let Some(&ch) = chars.get(index) {
        if ch == ')' || is_css_space(ch) {
            break;
        }
        if forbidden(ch) || matches!(ch, '"' | '\'' | '(' | '[' | ']') {
            return None;
        }
        index += 1;
    }
    while chars.get(index).is_some_and(|ch| is_css_space(*ch)) {
        index += 1;
    }
    (chars.get(index) == Some(&')')).then_some(index)
}

fn hidden_attribute(hidden: bool) -> &'static str {
    if hidden { " hidden" } else { "" }
}

fn control_flow_display(hidden: bool) -> &'static str {
    if hidden { "none" } else { "contents" }
}

fn control_flow_visibility_update(
    target: &str,
    visible_expression: &str,
    container: ControlContainer,
) -> String {
    // SVG elements have no `hidden` attribute; `display: none` alone hides a
    // `<g>` or `<tspan>` and everything inside it.
    let helper = if container.is_svg() {
        "__naosShowSvgBranch"
    } else {
        "__naosShowBranch"
    };
    format!("{helper}({target}, {visible_expression});")
}

/// The element that holds a control-flow branch or a list's rows. HTML uses a
/// `display: contents` span. Inside SVG a span would be an HTML element that
/// SVG does not render (and that the HTML parser moves out of the `<svg>`),
/// so SVG uses a `<g>`, or a `<tspan>` inside text content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ControlContainer {
    Html,
    SvgGroup,
    SvgText,
}

impl ControlContainer {
    fn new(svg_children: bool, svg_text: bool) -> Self {
        match (svg_children, svg_text) {
            (false, _) => Self::Html,
            (true, false) => Self::SvgGroup,
            (true, true) => Self::SvgText,
        }
    }

    fn tag_name(self) -> &'static str {
        match self {
            Self::Html => "span",
            Self::SvgGroup => "g",
            Self::SvgText => "tspan",
        }
    }

    fn is_svg(self) -> bool {
        self != Self::Html
    }

    /// Prerendered start tag of a control-flow or list container.
    fn dsd_container_start(self, control: &str, field: &str, hydrated: bool) -> String {
        let marker = if hydrated {
            format!(" data-naos-node=\"{}\"", escape_html_attribute(field))
        } else {
            String::new()
        };
        if self.is_svg() {
            format!(
                "<{} data-naos-control=\"{control}\"{marker}>",
                self.tag_name()
            )
        } else {
            format!("<span style=\"display: contents\" data-naos-control=\"{control}\"{marker}>")
        }
    }

    /// Prerendered start tag of a branch, hidden the way the client hides it.
    fn dsd_branch_start(self, field: &str, hidden: bool) -> String {
        let field = escape_html_attribute(field);
        if self.is_svg() {
            let style = if hidden {
                " style=\"display: none\""
            } else {
                ""
            };
            format!("<{} data-naos-node=\"{field}\"{style}>", self.tag_name())
        } else {
            format!(
                "<span style=\"display: {}\" data-naos-node=\"{field}\"{}>",
                control_flow_display(hidden),
                hidden_attribute(hidden)
            )
        }
    }

    fn dsd_end(self) -> String {
        format!("</{}>", self.tag_name())
    }
}

/// Whether children of this SVG element are text content, where a `<g>` does
/// not render but a `<tspan>` does.
fn is_svg_text_content(lower_tag_name: &str, parent_is_text_content: bool) -> bool {
    matches!(lower_tag_name, "text" | "tspan" | "textpath")
        || (parent_is_text_content && lower_tag_name == "a")
}

fn escape_html_text(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn escape_html_attribute(value: &str) -> String {
    escape_html_text(value).replace('"', "&quot;")
}

/// Text for a raw-text element (`<style>`, `<script>`, ...). The HTML parser
/// does not decode entities there, so the value is written unchanged except
/// for the start of any end tag (`</` followed by an ASCII letter), which is
/// written as `<\/` (a valid escape in CSS, JavaScript and JSON strings).
/// Escaping every end tag, not just `</tag`, keeps the value inert even when
/// the parser reads an enclosing element differently from the renderer (for
/// example an SVG `<title>` that the parser treats as an HTML RCDATA
/// `<title>`): the value can never close any element.
/// `<!--` is escaped too, so the value cannot switch the parser into the
/// escaped script states, where the real end tag could be swallowed. That
/// matters in any raw-text element, not only `<script>`: the parser may read
/// an enclosing element as an HTML `<script>`. Inside `<script>` it becomes
/// `\u003C!--` (valid in JavaScript and JSON strings), elsewhere `<\!--`
/// (`\!` is a valid CSS escape).
///
/// The trade-off is deliberate: a bound value holding markup in a non-CSS,
/// non-JavaScript raw-text element (`<xmp>`, `<script type="text/html">`)
/// keeps a visible backslash, which is preferable to markup that can end the
/// surrounding element.
fn escape_raw_text(value: &str, tag_name: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(index) = rest.find('<') {
        output.push_str(&rest[..index]);
        let after = &rest[index + 1..];
        if after.starts_with('/') && after[1..].starts_with(|c: char| c.is_ascii_alphabetic()) {
            output.push_str("<\\/");
            rest = &after[1..];
        } else if after.starts_with("!--") {
            output.push_str(if tag_name == "script" {
                "\\u003C"
            } else {
                "<\\"
            });
            rest = after;
        } else {
            output.push('<');
            rest = after;
        }
    }
    output.push_str(rest);
    output
}

fn required_expression_attribute<'a>(
    element: &'a TemplateElement,
    name: &str,
) -> CompilerResult<&'a str> {
    let Some(attribute) = optional_attribute(element, name) else {
        return Err(unsupported_at(
            format!("<{}> requires a `{name}` attribute.", element.tag_name),
            element.span,
        ));
    };
    let TemplateAttribute::Named { value, .. } = attribute else {
        return Err(unsupported_at(
            format!(
                "<{}> attribute `{name}` must use a braced expression.",
                element.tag_name
            ),
            element.span,
        ));
    };
    let AttributeValue::Expression(expression) = value else {
        return Err(unsupported_at(
            format!(
                "<{}> attribute `{name}` must use a braced expression.",
                element.tag_name
            ),
            element.span,
        ));
    };
    Ok(expression)
}

fn optional_attribute<'a>(
    element: &'a TemplateElement,
    name: &str,
) -> Option<&'a TemplateAttribute> {
    element
        .attributes
        .iter()
        .find(|attribute| {
            matches!(attribute, TemplateAttribute::Named { name: attribute_name, .. } if attribute_name == name)
        })
}

/// The parent element a list renders its rows into when the list is its only child.
struct ListContainer {
    variable: String,
    field: String,
}

/// How `emit_list_control` attaches the list's container element during `#mount`.
enum ListMountTarget<'a> {
    /// Imperative backend: create a `display: contents` span (or SVG `<g>`/`<tspan>`).
    CreateSpan,
    /// Sole child of an element: render rows directly into the parent element.
    ExistingParent(&'a ListContainer),
    /// Template backend non-sole list: the template already holds the anchor
    /// span and `mount()` walks directly to `this.#nodeN`.
    TemplateSpanHole,
}

/// `statement` for development builds only: nothing in production output, and
/// behind the bundler's flag in output that serves both.
fn development_line(mode: CompileMode, statement: &str) -> Option<String> {
    match mode {
        CompileMode::Production => None,
        CompileMode::Development => Some(statement.to_owned()),
        CompileMode::Auto => Some(format!("if (import.meta.env?.DEV ?? true) {statement}")),
    }
}

struct VirtualListSpec {
    field: String,
    /// The authored options. The ones the compiler doesn't know are read from
    /// the `#<field>Numbers` object. The first `connected()` creates it, and
    /// later ones keep it, because retained rows keep their `aria-rowindex`.
    config: TemplateListVirtual,
    /// The properties of that object, such as `size: ROW + GAP`.
    numbers: Vec<String>,
}

impl VirtualListSpec {
    fn new(field: String, authored: &TemplateListVirtual) -> Self {
        let mut config = authored.clone();
        let mut numbers = Vec::new();
        let mut collect = |option: &str, number: &mut TemplateListVirtualNumber| {
            if let TemplateListVirtualNumber::Constant(source) = number {
                numbers.push(format!("{option}: {source}"));
                *source = format!("this.#{field}Numbers.{option}");
            }
        };
        match &mut config.layout {
            TemplateListVirtualLayout::Fixed(size) => collect("size", size),
            TemplateListVirtualLayout::Measured(estimate) => collect("estimate", estimate),
        }
        if let Some(overscan) = &mut config.overscan {
            collect("overscan", overscan);
        }
        if let Some(header_rows) = &mut config.header_rows {
            collect("headerRows", header_rows);
        }
        if let Some(TemplateListVirtualScaled::MaxSize(max_size)) = &mut config.scaled {
            collect("maxSize", max_size);
        }
        Self {
            field,
            config,
            numbers,
        }
    }

    fn is_horizontal(&self) -> bool {
        self.config.axis == TemplateListVirtualAxis::Horizontal
    }

    /// The driver for scaled lists is also the only horizontal one.
    fn uses_scaled_driver(&self) -> bool {
        self.config.scaled.is_some() || self.is_horizontal()
    }

    /// Name of the module-level function that returns the numbers.
    fn numbers_function(&self) -> String {
        format!("__naosVirtual{}Numbers", capitalize_ascii(&self.field))
    }
}

struct KeepAliveListSpec {
    field: String,
    stale_record_variable: String,
    dispose_lines: Vec<String>,
}

struct ElementAncestor {
    tag_name: String,
    field: String,
    static_role: Option<String>,
    has_aria_rowcount: bool,
    header_rows: Option<u32>,
    contains_virtual_list: bool,
}

impl ElementAncestor {
    fn new(element: &TemplateElement, tag_name: String, field: String) -> Self {
        let mut ancestor = Self {
            tag_name,
            field,
            static_role: static_role(element),
            has_aria_rowcount: element_has_named_attribute(element, "aria-rowcount"),
            header_rows: None,
            contains_virtual_list: element_contains_virtual_list(element),
        };
        if ancestor.is_table_or_grid() {
            ancestor.header_rows = count_static_table_header_rows(element);
        }
        ancestor
    }

    fn is_table_or_grid(&self) -> bool {
        self.tag_name == "table"
            || matches!(
                self.static_role.as_deref(),
                Some("grid" | "table" | "treegrid")
            )
    }
}

enum VirtualAriaMode {
    SetPos {
        write_setsize: bool,
        write_posinset: bool,
    },
    TableRow {
        rowcount_target_field: Option<String>,
        /// JS source of the number of rows before the list.
        header_rows: String,
        write_rowindex: bool,
    },
}

/// The ARIA attributes a virtual list writes, from the element around it.
fn resolve_virtual_aria_mode(
    ancestors: &[ElementAncestor],
    config: &TemplateListVirtual,
    is_sole_child: bool,
    row_template: &TemplateElement,
    span: Option<DiagnosticSpan>,
) -> CompilerResult<VirtualAriaMode> {
    if config.scroller == TemplateListVirtualScroller::SelfContainer && !is_sole_child {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "<For> `virtual.scroller: \"self\"` requires <For> to be the sole child of its container element.",
            DIAGNOSTIC_HINT_LISTS,
            span,
        ));
    }

    let Some(parent) = ancestors.last() else {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "Cannot determine ARIA list or grid semantics for a root-level virtual <For>; wrap it in a list (`<ul>`, `<ol>`, `role=\"listbox\"`) or table/grid container.",
            DIAGNOSTIC_HINT_LISTS,
            span,
        ));
    };

    // A log is a live region that only grows at its end. Rows that scrolling
    // mounts may be announced as new messages.
    if ancestors
        .iter()
        .any(|ancestor| ancestor.static_role.as_deref() == Some("log"))
    {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "A virtual <For> can't be inside `role=\"log\"`. A log is a live region, and scrolling a virtual list mounts old rows again, so a screen reader may announce old messages as new. Use a list such as `<ul>` (or `role=\"feed\"` with `<article>` rows), and announce new messages from a separate, visually hidden `role=\"log\"` element that holds no virtual list.",
            DIAGNOSTIC_HINT_VIRTUAL_CONTAINER,
            span,
        ));
    }

    let parent_role = parent.static_role.as_deref();
    let is_feed = parent_role == Some("feed");
    if is_feed && !may_be_article(row_template) {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "A `role=\"feed\"` contains only articles. Return an `<article>` without another role from this virtual <For>, or set `role=\"article\"` on the row.",
            DIAGNOSTIC_HINT_VIRTUAL_CONTAINER,
            span,
        ));
    }

    let is_table_body_or_grid = matches!(parent.tag_name.as_str(), "tbody" | "table")
        || matches!(
            parent_role,
            Some("grid" | "table" | "treegrid" | "rowgroup")
        );

    if is_table_body_or_grid && config.axis == TemplateListVirtualAxis::Horizontal {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "<For> `virtual.axis: \"horizontal\"` can't be used in a table or grid, because its rows can't be laid out side by side. Use it in a list such as `<ul>` or `role=\"listbox\"`.",
            DIAGNOSTIC_HINT_LISTS,
            span,
        ));
    }

    if is_table_body_or_grid {
        let table_ancestor = ancestors
            .iter()
            .rev()
            .find(|ancestor| ancestor.is_table_or_grid());
        let write_rowindex = !element_has_named_attribute(row_template, "aria-rowindex");
        let header_rows = if let Some(explicit) = &config.header_rows {
            explicit.source().to_owned()
        } else if let Some(ancestor) = table_ancestor {
            if let Some(counted) = ancestor.header_rows {
                counted.to_string()
            } else if !write_rowindex {
                "0".to_owned()
            } else {
                return Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                    "Virtual table/grid header rows cannot be counted statically; pass `headerRows` in `virtual` options or set `aria-rowindex` explicitly.",
                    DIAGNOSTIC_HINT_LISTS,
                    span,
                ));
            }
        } else if !write_rowindex {
            "0".to_owned()
        } else {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "Virtual table/grid body has no enclosing table or grid in this template; pass `headerRows` in `virtual` options or set `aria-rowindex` explicitly.",
                DIAGNOSTIC_HINT_LISTS,
                span,
            ));
        };
        let rowcount_target_field = table_ancestor
            .filter(|ancestor| !ancestor.has_aria_rowcount)
            .map(|ancestor| ancestor.field.clone());
        return Ok(VirtualAriaMode::TableRow {
            rowcount_target_field,
            header_rows,
            write_rowindex,
        });
    }

    let is_list_container = is_feed
        || matches!(parent_role, Some("listbox" | "menu" | "tree" | "list"))
        || matches!(parent.tag_name.as_str(), "ul" | "ol" | "menu");

    if is_list_container {
        if config.header_rows.is_some() {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "<For> `virtual.headerRows` is only supported inside table or grid containers.",
                DIAGNOSTIC_HINT_LISTS,
                span,
            ));
        }
        return Ok(VirtualAriaMode::SetPos {
            write_setsize: !element_has_named_attribute(row_template, "aria-setsize"),
            write_posinset: !element_has_named_attribute(row_template, "aria-posinset"),
        });
    }

    Err(unsupported_with_code_at(
        DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
        "Cannot determine ARIA list or grid semantics for virtual <For>; add a static `role` (for example `role=\"listbox\"`, `role=\"list\"`, `role=\"feed\"`, or `role=\"grid\"`) or render inside `<ul>`, `<ol>`, or `<tbody>`.",
        DIAGNOSTIC_HINT_VIRTUAL_CONTAINER,
        span,
    ))
}

fn static_string_attribute(element: &TemplateElement, name: &str) -> Option<String> {
    element
        .attributes
        .iter()
        .find_map(|attribute| match attribute {
            TemplateAttribute::Named {
                name: attribute_name,
                value: AttributeValue::Static(value),
            } if attribute_name == name => Some(value.clone()),
            _ => None,
        })
}

/// The role of an element with a static `role` attribute. The other tokens are
/// fallbacks for browsers that don't know the first one.
pub(crate) fn static_role(element: &TemplateElement) -> Option<String> {
    static_string_attribute(element, "role")?
        .split_ascii_whitespace()
        .next()
        .map(str::to_ascii_lowercase)
}

pub(crate) fn element_has_named_attribute(element: &TemplateElement, name: &str) -> bool {
    element.attributes.iter().any(|attribute| {
        matches!(
            attribute,
            TemplateAttribute::Named {
                name: attribute_name,
                ..
            } if attribute_name == name
        )
    })
}

/// Whether a row can have the `article` role. Components and dynamic roles may
/// set it where the compiler can't see it.
fn may_be_article(row: &TemplateElement) -> bool {
    static_role(row).map_or_else(
        || {
            row.tag_name.eq_ignore_ascii_case("article")
                || is_pascal_case_identifier(&row.tag_name)
                || row.tag_name.contains('-')
                || element_has_named_attribute(row, "role")
                || has_spread_attribute(row)
        },
        |role| role == "article",
    )
}

fn element_contains_virtual_list(element: &TemplateElement) -> bool {
    element.children.iter().any(|child| match child {
        TemplateChild::List(list) => list.r#virtual.is_some(),
        TemplateChild::Element(child_element) => element_contains_virtual_list(child_element),
        TemplateChild::Expression(_) | TemplateChild::Text(_) => false,
    })
}

/// Counts static header rows in a table or grid before its virtualized body.
/// Returns `None` when header rows cannot be counted statically (for example
/// when a `<slot>`, imported component, or dynamic control flow precedes the body).
fn count_static_table_header_rows(element: &TemplateElement) -> Option<u32> {
    let mut count = 0u32;
    for child in &element.children {
        match child {
            TemplateChild::Text(text) if text.trim().is_empty() => {}
            TemplateChild::Element(child_el) => {
                let tag = child_el.tag_name.to_ascii_lowercase();
                if is_pascal_case_identifier(&child_el.tag_name)
                    || matches!(tag.as_str(), "slot" | "show" | "switch" | "for" | "index")
                {
                    if element_contains_virtual_list(child_el) {
                        return Some(count);
                    }
                    return None;
                }
                if element_contains_virtual_list(child_el) {
                    return Some(count);
                }
                if tag == "thead" {
                    for head_child in &child_el.children {
                        match head_child {
                            TemplateChild::Text(text) if text.trim().is_empty() => {}
                            TemplateChild::Element(row)
                                if row.tag_name.eq_ignore_ascii_case("tr") =>
                            {
                                count += 1;
                            }
                            _ => return None,
                        }
                    }
                } else if tag == "tr" || static_role(child_el).as_deref() == Some("row") {
                    count += 1;
                } else if static_role(child_el).as_deref() == Some("rowgroup") {
                    for group_child in &child_el.children {
                        match group_child {
                            TemplateChild::Text(text) if text.trim().is_empty() => {}
                            TemplateChild::Element(row)
                                if row.tag_name.eq_ignore_ascii_case("tr")
                                    || static_role(row).as_deref() == Some("row") =>
                            {
                                count += 1;
                            }
                            _ => return None,
                        }
                    }
                }
            }
            TemplateChild::List(list) if list.r#virtual.is_some() => return Some(count),
            _ => return None,
        }
    }
    Some(count)
}

/// The `const` lines of a row scope whose name `code` mentions.
fn used_scope_lines(scope_lines: &[String], code: &str) -> Vec<String> {
    scope_lines
        .iter()
        .filter(|line| {
            line.strip_prefix("const ")
                .and_then(|line| line.split_once(" = "))
                .is_none_or(|(name, _)| mentions_identifier(code, name))
        })
        .cloned()
        .collect()
}

/// Calls every callback ref of a row with its current value.
fn row_ref_lines(
    renderer: &ListRenderer,
    refs: &[RowRefBinding],
    record_variable: &str,
) -> Vec<String> {
    let calls = refs
        .iter()
        .map(|binding| {
            format!(
                "{record_variable}.{}({});",
                binding.property,
                binding.argument()
            )
        })
        .collect::<Vec<_>>();
    let mut lines = used_scope_lines(
        &list_row_binding_scope_lines(renderer, record_variable),
        &calls.join("\n"),
    );
    lines.extend(calls);
    lines
}

/// Rows of an item-keyed list update whose key an earlier row of the same
/// update already used (#236). Each such row gets a record of its own that
/// stays out of the records map, so it renders like any other row instead of
/// sharing or overwriting the first row's record. The next update releases it,
/// and development builds warn once per list.
struct ListDuplicateKeys {
    /// Whether the current row's key is a duplicate.
    flag: String,
    /// This update's duplicate rows; `None` when a row holds nothing to release.
    local: Option<String>,
    /// The previous update's duplicate rows.
    field: String,
}

impl ListDuplicateKeys {
    fn new(field: &str, tracked: bool) -> Self {
        Self {
            flag: format!("{field}Duplicate"),
            local: tracked.then(|| format!("{field}Duplicates")),
            field: format!("{field}Duplicates"),
        }
    }

    /// The row lookup: a duplicate key never reuses the first row's record.
    fn lookup_lines(&self, record: &str, key: &str, previous: &str, next: &str) -> [String; 2] {
        [
            format!("const {} = {next}.has({key});", self.flag),
            format!(
                "let {record} = {} ? undefined : {previous}.get({key});",
                self.flag
            ),
        ]
    }

    /// Stores the row: in the records map, or with this update's duplicates.
    fn store_lines(
        &self,
        record: &str,
        key: &str,
        next: &str,
        container: &str,
        mode: CompileMode,
    ) -> Vec<String> {
        let warn_line = match mode {
            CompileMode::Production => None,
            CompileMode::Development => Some(format!(
                "  __naosWarnDuplicateKey(this.#{container}, this.localName, {key});"
            )),
            CompileMode::Auto => Some(format!(
                "  if (import.meta.env?.DEV ?? true) __naosWarnDuplicateKey(this.#{container}, this.localName, {key});"
            )),
        };
        if self.local.is_none() && warn_line.is_none() {
            return vec![format!("if (!{}) {next}.set({key}, {record});", self.flag)];
        }
        let mut lines = vec![format!("if ({}) {{", self.flag)];
        if let Some(local) = &self.local {
            lines.push(format!("  ({local} ??= []).push({record});"));
        }
        if let Some(warn_line) = warn_line {
            lines.push(warn_line);
        }
        lines.push(format!("}} else {next}.set({key}, {record});"));
        lines
    }

    /// Releases the previous update's duplicate rows and keeps this update's.
    fn release_lines(&self, stale_record: &str, dispose_lines: &[String]) -> Vec<String> {
        let Some(local) = &self.local else {
            return Vec::new();
        };
        let mut lines = vec![format!(
            "for (const {stale_record} of this.#{} ?? []) {{",
            self.field
        )];
        lines.extend(dispose_lines.iter().map(|line| format!("  {line}")));
        lines.push("}".to_owned());
        lines.push(format!("this.#{} = {local};", self.field));
        lines
    }

    /// The rows a ref pass visits: the records map and this update's duplicates.
    fn rows_expression(&self, next: &str) -> String {
        match &self.local {
            Some(local) => {
                format!(
                    "{local} === undefined ? {next}.values() : [...{next}.values(), ...{local}]"
                )
            }
            None => format!("{next}.values()"),
        }
    }
}

/// Whether a row listener can move to one listener on the list container
/// (#224). Everything the container could change stays on the row element:
///
/// - Only common native events that bubble. Custom events stay, because a
///   child can emit one while its row is being removed. Frequent events such
///   as `pointermove` would run the container listener on every dispatch, and
///   `wheel` or `touchstart` on the container would slow scrolling down.
/// - Handlers with listener options or the per-invocation abort signal need
///   their own registration.
/// - On an element with a `ref`, a spread or custom element code, other
///   listeners on that element could depend on running after this one.
/// - Custom elements inside the element can dispatch a native event name while
///   they disconnect, when the row has already left the container.
fn row_event_is_delegable(
    element: &TemplateElement,
    event_name: &str,
    handler: &TemplateEventHandler,
    metadata: Option<&AstMetadata>,
) -> bool {
    matches!(
        event_name,
        "click"
            | "dblclick"
            | "input"
            | "change"
            | "keydown"
            | "keyup"
            | "pointerdown"
            | "pointerup"
            | "mousedown"
            | "mouseup"
            | "focusin"
            | "focusout"
    ) && handler.options_expression.is_none()
        && !handler_takes_signal_with_metadata(&handler.handler_expression, metadata)
        && !template_element_has_custom_elements(element)
        && !element.attributes.iter().any(|attribute| match attribute {
            TemplateAttribute::Spread { .. } => true,
            TemplateAttribute::Named { name, .. } => name == "ref" || name == "is",
        })
        // `onDblClick` next to `onDblclick` is two listeners for one event.
        && element
            .attributes
            .iter()
            .filter(|attribute| {
                matches!(attribute, TemplateAttribute::Named { name, .. }
                    if event_name_from_attribute(name).as_deref() == Some(event_name))
            })
            .count()
            == 1
}

fn list_dispose_lines(row_template: &ListRowTemplate, stale_record_variable: &str) -> Vec<String> {
    let mut dispose_lines = Vec::new();
    for binding in &row_template.refs {
        dispose_lines.push(format!("{stale_record_variable}.{}();", binding.property));
    }
    // Delegated listeners belong to the container; the row has none to remove.
    for listener in row_template
        .listeners
        .iter()
        .filter(|listener| !listener.delegated)
    {
        dispose_lines.push(format!(
            "{stale_record_variable}.{}();",
            listener.dispose_property
        ));
    }
    dispose_lines
}

struct ListRowTemplate {
    root_variable: String,
    prototype_ops: Vec<DomOp>,
    walk_lines: Vec<String>,
    record_properties: Vec<String>,
    uses_self_alias: bool,
    bindings: Vec<ListRowBinding>,
    listeners: Vec<ListRowListener>,
    refs: Vec<RowRefBinding>,
}

struct ListRowBuild {
    prefix: String,
    record_variable: String,
    item_name: String,
    index_name: String,
    /// Raw row key expression for non-virtual item-keyed `<For>` lists, used
    /// to detect when a keyed selector reuses `rec.key` directly (#533).
    row_key_raw: Option<String>,
    next_index: usize,
    prototype_ops: Vec<DomOp>,
    nodes: Vec<ListRowNode>,
    record_properties: Vec<String>,
    record_targets: BTreeSet<usize>,
    bindings: Vec<ListRowBinding>,
    listeners: Vec<ListRowListener>,
    refs: Vec<RowRefBinding>,
    /// Enclosing `<Show>`/`<Switch>` branches in the row:
    /// `(js_guard, guard_uses_row_local, guard_external_deps)`.
    guards: Vec<(String, bool, ReactiveDependencies)>,
    uses_self_alias: bool,
}

impl ListRowBuild {
    fn guard(&self) -> Option<String> {
        (!self.guards.is_empty()).then(|| {
            self.guards
                .iter()
                .map(|(guard, _, _)| guard.as_str())
                .collect::<Vec<_>>()
                .join(" && ")
        })
    }

    /// Adds a binding that runs only while its enclosing branches are active.
    fn push_binding(
        &mut self,
        write: ListRowWrite,
        cache_property: String,
        keyed: Option<ListRowKeyedBinding>,
        mut uses_row_local: bool,
        mut external_deps: ReactiveDependencies,
    ) {
        let guard = self.guard();
        for (_, guard_row_local, guard_deps) in &self.guards {
            uses_row_local |= *guard_row_local;
            external_deps = merge_dependencies(external_deps, guard_deps);
        }
        self.bindings.push(ListRowBinding {
            write,
            cache_property,
            keyed,
            guard,
            uses_row_local,
            external_deps,
        });
    }
}

/// One node of a list row prototype, in document order.
struct ListRowNode {
    variable: String,
    /// Its name on the row record. Minifiers keep property names, so these
    /// are short: `n0` for an element, `t1` for a text node.
    property: String,
    children: Vec<usize>,
    /// A `<template>` keeps its children in `.content`.
    content: bool,
    /// The row needs a handle to this node.
    needed: bool,
}

struct RowRefBinding {
    property: String,
    raw_expression: String,
    expression: String,
    /// The enclosing row branch condition; while it is false the ref is
    /// released instead of evaluated.
    guard: Option<String>,
}

impl RowRefBinding {
    fn argument(&self) -> String {
        match &self.guard {
            Some(guard) => format!("({guard}) ? ({}) : null", self.expression),
            None => self.expression.clone(),
        }
    }
}

struct ListRowListener {
    /// Handled through one listener on the list container (#224).
    delegated: bool,
    target: String,
    dispose_property: String,
    event_name: String,
    handler_expression: String,
    options_expression: Option<String>,
}

enum ListRowWrite {
    /// Text node data, cached as the written string.
    Text { target: String, value: String },
    /// A JSX attribute with `setAttr()` semantics, cached as the written string or `null`.
    Attribute {
        target: String,
        name: String,
        expression: String,
        remove_false: bool,
        initially_present: bool,
        /// A compiler-known child component or a custom element, written
        /// through `setChildAttr()`.
        child_component: bool,
        /// The authored prop name when it differs from `name`, so the child
        /// writer can find a rich prop (#230).
        prop: Option<String>,
        /// Namespace of an `xlink:*` or `xml:*` attribute on an SVG or
        /// MathML element, written with `setAttributeNS()`.
        namespace: Option<&'static str>,
    },
    /// Re-applied on every row update (live properties, styles, spreads).
    Statement(String),
}

struct ListRowKeyedBinding {
    selector_name: String,
    key_expression: String,
    /// Record property holding the selector key when it differs from `rec.key`
    /// (or `None` when the list-level binding reuses `rec.key` directly).
    key_property: Option<String>,
}

struct ListRowBinding {
    write: ListRowWrite,
    cache_property: String,
    keyed: Option<ListRowKeyedBinding>,
    /// Inside a `<Show>`/`<Switch>` branch, the condition under which the
    /// binding is evaluated. While it is false the value stays uncached, so
    /// the first update after the branch becomes active writes it.
    guard: Option<String>,
    /// True when this binding (or its enclosing row guard) reads the row item
    /// or index parameter.
    uses_row_local: bool,
    /// Outer component sources read by this binding (and its enclosing row guard).
    external_deps: ReactiveDependencies,
}

impl ListRowWrite {
    /// Whether this hands the function `accessor` itself to a child component,
    /// rather than the value it returns.
    fn passes_to_child(&self, accessor: &str) -> bool {
        let Self::Attribute {
            child_component: true,
            expression,
            ..
        } = self
        else {
            return false;
        };
        expression.contains("\\u")
            || identifier_ends(expression, accessor)
                .any(|end| !expression[end..].trim_start().starts_with('('))
    }

    /// The cached value of a row that has not been bound yet: what its
    /// prototype holds, so the first pass writes only what differs. A child
    /// component and an attribute the prototype already carries are always
    /// written: `false` still sets the prop of a Naos child that never had the
    /// attribute (#287). So is a `guarded` binding, because a ref may have
    /// changed the node by the time its branch is first shown.
    fn initial_cache(&self, guarded: bool) -> Option<&'static str> {
        match self {
            Self::Text { .. } | Self::Attribute { .. } if guarded => Some("undefined"),
            Self::Text { .. } => Some("\"\""),
            Self::Attribute {
                child_component,
                initially_present,
                ..
            } => Some(if *child_component || *initially_present {
                "undefined"
            } else {
                "null"
            }),
            Self::Statement(_) => None,
        }
    }
}

impl ListRowBinding {
    /// Evaluates a row's value and writes it only when it changed.
    fn update_lines(&self, record: &str) -> Vec<String> {
        let lines = self.unguarded_update_lines(record);
        let Some(guard) = &self.guard else {
            return lines;
        };
        let mut wrapped = Vec::with_capacity(lines.len() + 2);
        wrapped.push(format!("if ({guard}) {{"));
        wrapped.extend(lines.into_iter().map(|line| format!("  {line}")));
        wrapped.push("}".to_owned());
        wrapped
    }

    fn unguarded_update_lines(&self, record: &str) -> Vec<String> {
        let cache = &self.cache_property;
        // Reserved, so it never shadows an authored name in the row scope.
        let local = format!("__naos_{cache}");
        let changed = format!("if ({local} !== {record}.{cache})");
        match &self.write {
            ListRowWrite::Text { target, value } => vec![
                format!("const {local} = {value};"),
                format!("{changed} {record}.{target}.data = {record}.{cache} = {local};"),
            ],
            ListRowWrite::Attribute {
                target,
                name,
                prop,
                expression,
                remove_false,
                child_component,
                namespace,
                ..
            } => {
                let value =
                    list_row_attribute_value(name, expression, *remove_false, *child_component);
                let element = format!("{record}.{target}");
                let next = format!("{record}.{cache} = {local}");
                let write = if *child_component {
                    format!(
                        "__naosSetChildAttr({element}, \"{}\", {next}{});",
                        escape_js_string(name),
                        child_prop_argument(prop.as_deref())
                    )
                } else {
                    set_attr_call(&element, &escape_js_string(name), &next, "", *namespace)
                };
                vec![
                    format!("const {local} = {value};"),
                    format!("{changed} {write}"),
                ]
            }
            ListRowWrite::Statement(line) => vec![line.clone()],
        }
    }
}

/// Normalizes an attribute value the way `setAttr()` writes it: `null` removes.
/// A Naos child also gets `false` itself, which `setChildAttr()` tells apart.
/// An enumerated attribute on a native element writes its keyword for `true`
/// and `false` (see [`enumerated_boolean_keywords`]).
fn list_row_attribute_value(
    name: &str,
    expression: &str,
    remove_false: bool,
    child_component: bool,
) -> String {
    let expression = expression.trim();
    if remove_false && child_component {
        // A Naos child tells `false` (set the prop false) from `null` and
        // `undefined` (restore its default), so the cache keeps `false`. It
        // also keeps arrays, objects and functions for rich props (#230), so
        // a new value is written and the same one is not.
        return format!("({expression}) ?? null");
    }
    let remove_false = if remove_false { "" } else { ", false" };
    if child_component {
        return format!("__naosAttrValue({expression}{remove_false})");
    }
    format!(
        "__naosAttrValue({}{remove_false})",
        attribute_value(name, expression)
    )
}

fn list_row_text_node(
    build: &mut ListRowBuild,
    parent: usize,
    parent_expression: &str,
    value: &str,
) -> usize {
    let variable = format!("{}Text{}", build.prefix, build.next_index);
    let property = format!("t{}", build.next_index);
    build.next_index += 1;
    build.prototype_ops.push(DomOp::text(
        &variable,
        &format!("\"{}\"", escape_js_string(value)),
    ));
    build
        .prototype_ops
        .push(DomOp::append_node(parent_expression, &variable));
    let node = build.nodes.len();
    build.nodes.push(ListRowNode {
        variable,
        property,
        children: Vec::new(),
        content: false,
        needed: false,
    });
    build.nodes[parent].children.push(node);
    node
}

/// Adds a control-flow container (see [`ControlContainer`]) to a row prototype.
fn list_row_control_node(
    build: &mut ListRowBuild,
    parent: usize,
    parent_expression: &str,
    container: ControlContainer,
    control: Option<&'static str>,
) -> usize {
    let variable = format!("{}Node{}", build.prefix, build.next_index);
    let property = format!("n{}", build.next_index);
    build.next_index += 1;
    build
        .prototype_ops
        .push(DomOp::control(&variable, container, control));
    build
        .prototype_ops
        .push(DomOp::append_node(parent_expression, &variable));
    let node = build.nodes.len();
    build.nodes.push(ListRowNode {
        variable,
        property,
        children: Vec::new(),
        content: false,
        needed: false,
    });
    build.nodes[parent].children.push(node);
    node
}

/// Keeps a handle to a row node on the record, for bindings that update it,
/// and returns its record property.
fn list_row_target(build: &mut ListRowBuild, node: usize) -> String {
    build.nodes[node].needed = true;
    let property = build.nodes[node].property.clone();
    if build.record_targets.insert(node) {
        build
            .record_properties
            .push(format!("{property}: {}", build.nodes[node].variable));
    }
    property
}

fn list_row_subtree_needed(nodes: &[ListRowNode], node: usize) -> bool {
    nodes[node].needed
        || nodes[node]
            .children
            .iter()
            .any(|&child| list_row_subtree_needed(nodes, child))
}

/// Emits firstChild/nextSibling reads from a cloned row to every node it needs.
fn list_row_walk(nodes: &[ListRowNode], node: usize, lines: &mut Vec<String>) {
    let parent = &nodes[node];
    let base = if parent.content {
        format!("{}.content", parent.variable)
    } else {
        parent.variable.clone()
    };
    let mut previous: Option<(usize, &str)> = None;
    for (position, &child) in parent.children.iter().enumerate() {
        if !list_row_subtree_needed(nodes, child) {
            continue;
        }
        let expression = match previous {
            Some((previous_position, variable)) => format!(
                "{variable}{}",
                ".nextSibling".repeat(position - previous_position)
            ),
            None => format!("{base}.firstChild{}", ".nextSibling".repeat(position)),
        };
        lines.push(format!("const {} = {expression};", nodes[child].variable));
        previous = Some((position, nodes[child].variable.as_str()));
        list_row_walk(nodes, child, lines);
    }
}

fn element_has_static_attribute(
    element: &TemplateElement,
    attribute_name: &str,
    is_component_element: bool,
) -> bool {
    element.attributes.iter().any(|attribute| {
        matches!(
            attribute,
            TemplateAttribute::Named {
                name,
                value: AttributeValue::Static(_) | AttributeValue::Boolean,
            } if attribute_name_for_element(name, is_component_element) == attribute_name
        )
    })
}

/// A list that is the only child of a plain element renders its rows directly
/// into that element instead of a `display: contents` wrapper.
fn sole_list_child(element: &TemplateElement) -> Option<&TemplateChild> {
    if is_pascal_case_identifier(&element.tag_name)
        || matches!(
            element.tag_name.as_str(),
            "template" | "Show" | "Switch" | "Match" | "For" | "Index"
        )
        || element
            .attributes
            .iter()
            .any(|attribute| matches!(attribute, TemplateAttribute::Spread { .. }))
    {
        return None;
    }
    let mut significant = element.children.iter().filter(|child| match child {
        TemplateChild::Text(text) => jsx_text_literal(text).is_some(),
        TemplateChild::Expression(expression) => !expression.trim().is_empty(),
        TemplateChild::Element(_) | TemplateChild::List(_) => true,
    });
    let child = significant.next()?;
    if significant.next().is_some() {
        return None;
    }
    match child {
        TemplateChild::List(_) => Some(child),
        TemplateChild::Element(list) if list.tag_name == "For" || list.tag_name == "Index" => {
            Some(child)
        }
        _ => None,
    }
}

/// Whether any JSX listener might use its invocation signal, which aborts on disconnect.
fn template_handlers_may_use_signal(
    element: &TemplateElement,
    metadata: Option<&AstMetadata>,
) -> bool {
    element.attributes.iter().any(|attribute| match attribute {
        TemplateAttribute::Named {
            value: AttributeValue::EventHandler(handler),
            ..
        } => {
            handler.options_expression.is_some()
                || handler_takes_signal_with_metadata(&handler.handler_expression, metadata)
        }
        TemplateAttribute::Named {
            value: AttributeValue::Element(fallback),
            ..
        } => template_handlers_may_use_signal(fallback, metadata),
        TemplateAttribute::Named { .. } | TemplateAttribute::Spread { .. } => false,
    }) || element.children.iter().any(|child| match child {
        TemplateChild::Element(child) => template_handlers_may_use_signal(child, metadata),
        TemplateChild::List(list) => template_handlers_may_use_signal(&list.template, metadata),
        TemplateChild::Expression(_) | TemplateChild::Text(_) => false,
    })
}

fn capitalize_ascii(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
        None => String::new(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct KeyedSelectorUse {
    selector_name: String,
    key_expression: String,
}

type ListRenderer = TemplateList;

#[derive(Debug, Clone, PartialEq, Eq)]
struct SwitchMatch {
    when: Option<String>,
    children: Vec<TemplateChild>,
}

fn parse_switch_matches(element: &TemplateElement) -> CompilerResult<Vec<SwitchMatch>> {
    if !element.attributes.is_empty() {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
            "<Switch> does not support attributes in this milestone.",
            DIAGNOSTIC_HINT_SWITCH,
            element.span,
        ));
    }

    let mut matches = Vec::new();
    let mut seen_default = false;
    for child in &element.children {
        match child {
            TemplateChild::Text(text) if text.trim().is_empty() => {}
            TemplateChild::Element(match_element) if match_element.tag_name == "Match" => {
                if seen_default {
                    return Err(unsupported_with_code_at(
                        DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                        "<Switch> default <Match> must be the last arm.",
                        DIAGNOSTIC_HINT_SWITCH,
                        match_element.span,
                    ));
                }
                let when = parse_match_when(match_element)?;
                if when.is_none() {
                    seen_default = true;
                }
                matches.push(SwitchMatch {
                    when,
                    children: match_element.children.clone(),
                });
            }
            _ => {
                return Err(unsupported_with_code_at(
                    DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                    "<Switch> children must be static <Match> elements.",
                    DIAGNOSTIC_HINT_SWITCH,
                    element.span,
                ));
            }
        }
    }

    if matches.is_empty() {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
            "<Switch> requires at least one <Match> child.",
            DIAGNOSTIC_HINT_SWITCH,
            element.span,
        ));
    }

    Ok(matches)
}

fn parse_match_when(element: &TemplateElement) -> CompilerResult<Option<String>> {
    let mut when = None;
    for attribute in &element.attributes {
        let TemplateAttribute::Named { name, value } = attribute else {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> does not support JSX spread attributes.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        };
        if name != "when" {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> supports only the optional `when` attribute.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        if when.is_some() {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> can declare `when` only once.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        let AttributeValue::Expression(expression) = value else {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> `when` must use a braced expression.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        };
        if expression.trim().is_empty() {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "<Match> `when` must not be empty.",
                DIAGNOSTIC_HINT_SWITCH,
                element.span,
            ));
        }
        when = Some(expression.trim().to_owned());
    }
    Ok(when)
}

fn parse_for_renderer(element: &TemplateElement) -> CompilerResult<&ListRenderer> {
    list_renderer_child(element, "<For>", |kind| {
        matches!(kind, TemplateListKind::ItemKeyed { .. })
    })
}

fn parse_index_renderer(element: &TemplateElement) -> CompilerResult<&ListRenderer> {
    list_renderer_child(element, "<Index>", |kind| {
        matches!(kind, TemplateListKind::IndexKeyed)
    })
}

fn list_renderer_child<'a>(
    element: &'a TemplateElement,
    label: &str,
    expected_kind: impl FnOnce(&TemplateListKind) -> bool,
) -> CompilerResult<&'a ListRenderer> {
    let [TemplateChild::List(renderer)] = element.children.as_slice() else {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            format!("{label} requires exactly one braced arrow-function child."),
            DIAGNOSTIC_HINT_LISTS,
            element.span,
        ));
    };
    if !expected_kind(&renderer.kind) {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            format!("{label} contains an invalid list reconciliation strategy."),
            DIAGNOSTIC_HINT_LISTS,
            renderer.span,
        ));
    }
    Ok(renderer)
}

/// The attribute name `propsSpec()` derives from a prop's name.
fn default_attribute_name(name: &str) -> String {
    let mut attribute = String::with_capacity(name.len() + 2);
    for ch in name.chars() {
        if ch.is_ascii_uppercase() {
            attribute.push('-');
        }
        attribute.push(ch.to_ascii_lowercase());
    }
    attribute
}

/// Whether a default is a primitive literal, so that one evaluation serves
/// every instance.
fn is_literal_default(default: &str) -> bool {
    let default = default.trim();
    if matches!(default, "true" | "false" | "null" | "undefined") {
        return true;
    }
    if default.starts_with(|first: char| first.is_ascii_digit() || matches!(first, '-' | '.')) {
        // `parse()` also takes `-inf`, which is an identifier here.
        return !default.contains("inf") && default.parse::<f64>().is_ok();
    }
    let mut characters = default.chars();
    let Some(quote @ ('"' | '\'')) = characters.next() else {
        return false;
    };
    let mut escaped = false;
    for character in characters.by_ref() {
        if escaped {
            escaped = false;
        } else if character == '\\' {
            escaped = true;
        } else if character == quote {
            break;
        }
    }
    characters.next().is_none()
}

fn default_value_for_prop(prop: &PropDefinition) -> String {
    if prop.default_value.trim().is_empty() {
        match prop.kind {
            PropKind::String => "\"\"".to_owned(),
            PropKind::Boolean => "false".to_owned(),
            PropKind::Number => "0".to_owned(),
            PropKind::Rich => "undefined".to_owned(),
        }
    } else {
        prop.default_value.clone()
    }
}

/// `name` as part of a JavaScript identifier. `-` becomes `_` as before.
/// `$` starts an escape for everything else an identifier can't hold, so
/// distinct names stay distinct: `_` is `$_`, `$` is `$$`, and any other
/// character (the `:` of `xlink:href` or `xml:lang`) is `$u` plus its code
/// point in hex, closed by `$`.
fn identifier_fragment(name: &str) -> String {
    let mut fragment = String::with_capacity(name.len());
    for ch in name.chars() {
        match ch {
            'a'..='z' | 'A'..='Z' | '0'..='9' => fragment.push(ch),
            '-' => fragment.push('_'),
            '_' => fragment.push_str("$_"),
            '$' => fragment.push_str("$$"),
            _ => {
                write!(fragment, "$u{:x}$", u32::from(ch)).expect("writing to a String cannot fail")
            }
        }
    }
    fragment
}

const XLINK_NAMESPACE: &str = "http://www.w3.org/1999/xlink";
const XML_NAMESPACE: &str = "http://www.w3.org/XML/1998/namespace";

/// The namespace the HTML parser puts `name` in on an SVG or MathML element
/// ("adjust foreign attributes"). Client-built elements write these with
/// `setAttributeNS()` so they match prerendered, parsed ones (#508).
fn foreign_attribute_namespace(name: &str) -> Option<&'static str> {
    match name {
        "xlink:actuate" | "xlink:arcrole" | "xlink:href" | "xlink:role" | "xlink:show"
        | "xlink:title" | "xlink:type" => Some(XLINK_NAMESPACE),
        "xml:lang" | "xml:space" => Some(XML_NAMESPACE),
        _ => None,
    }
}

/// `target.setAttribute(name, value);`, or `setAttributeNS()` with the
/// qualified name when `namespace` is given. `value` is JavaScript source.
fn set_attribute_statement(
    target: &str,
    name: &str,
    value: &str,
    namespace: Option<&str>,
) -> String {
    let name = escape_js_string(name);
    match namespace {
        Some(namespace) => {
            format!("{target}.setAttributeNS(\"{namespace}\", \"{name}\", {value});")
        }
        None => format!("{target}.setAttribute(\"{name}\", {value});"),
    }
}

/// The `setAttr()` call for a bound attribute, or `setAttrNS()` when the
/// attribute is namespaced. `remove_false` is the optional trailing argument.
fn set_attr_call(
    target: &str,
    name: &str,
    value: &str,
    remove_false: &str,
    namespace: Option<&str>,
) -> String {
    match namespace {
        Some(namespace) => {
            format!("__naosSetAttrNS({target}, \"{namespace}\", \"{name}\", {value});")
        }
        None => format!("__naosSetAttr({target}, \"{name}\", {value}{remove_false});"),
    }
}

/// Whether `name` on a native `tag_name` is a checkedness attribute: the
/// attribute only sets the default, so once the user toggles the control only
/// the property controls what it shows (#222).
fn live_checkedness_property(tag_name: &str, name: &str) -> bool {
    (name == "checked" && tag_name.eq_ignore_ascii_case("input"))
        || (name == "selected" && tag_name.eq_ignore_ascii_case("option"))
}

fn dynamic_attribute_update(
    target: &str,
    tag_name: &str,
    name: &str,
    expression: &str,
    namespace: Option<&str>,
) -> String {
    if name == "disabled" || live_checkedness_property(tag_name, name) {
        return format!("__naosSetBoolean({target}, \"{name}\", {expression});");
    }
    if name == "value" {
        return format!("__naosSetValue({target}, {expression});");
    }
    let remove_false = if name.starts_with("aria-") {
        ", false"
    } else {
        ""
    };
    set_attr_call(
        target,
        name,
        &attribute_value(name, expression),
        remove_false,
        namespace,
    )
}

/// Text update; a binding that reruns on every flush writes only changed text.
fn dynamic_text_update(
    field: &str,
    expression: &str,
    dependencies: &ReactiveDependencies,
) -> String {
    if *dependencies == ReactiveDependencies::Unknown {
        return format!(
            "const {field}_value = {expression}; if (this.#{field}.data !== {field}_value) this.#{field}.data = {field}_value;"
        );
    }
    format!("this.#{field}.data = {expression};")
}

/// `setAttr` guarded by the attribute's current DOM value, for plain
/// attributes without a live property counterpart.
fn diffed_attribute_update(
    target: &str,
    target_key: &str,
    name: &str,
    expression: &str,
    namespace: Option<&str>,
) -> Option<String> {
    if matches!(
        name,
        "disabled" | "value" | "checked" | "selected" | "indeterminate"
    ) {
        return None;
    }
    let value = attribute_value(name, expression);
    let Some(namespace) = namespace else {
        let remove_false = if name.starts_with("aria-") {
            ", false"
        } else {
            ""
        };
        return Some(format!(
            "__naosDiffAttr({target}, \"{name}\", {value}{remove_false});"
        ));
    };
    // A namespaced attribute is read by namespace and local name, so an
    // un-namespaced attribute with the same qualified name doesn't match.
    let value_variable = format!("{target_key}_{}_value", identifier_fragment(name));
    let local_name = name.split_once(':').map_or(name, |(_, local)| local);
    Some(format!(
        "const {value_variable} = {value}; if ({target}.getAttributeNS(\"{namespace}\", \"{local_name}\") !== ({value_variable} == null || {value_variable} === false ? null : String({value_variable}))) {}",
        set_attr_call(target, name, &value_variable, "", Some(namespace))
    ))
}

/// Mirrors `dynamic_attribute_update()` for compiler-known child components.
/// The trailing `setChildAttr()` arguments naming the authored prop when it
/// differs from the attribute name, such as `todoItems` for `todo-items`.
fn child_prop_argument(prop: Option<&str>) -> String {
    prop.map(|prop| format!(", true, \"{}\"", escape_js_string(prop)))
        .unwrap_or_default()
}

fn dynamic_child_attribute_update(
    target: &str,
    target_key: &str,
    name: &str,
    prop: &str,
    expression: &str,
) -> String {
    let value_variable = format!("{target_key}_{}_value", identifier_fragment(name));
    // `null` and `undefined` reach the runtime as they are, so a Naos child
    // restores its declared default for them (#287).
    if name == "disabled" {
        return format!(
            "const {value_variable}Raw = {expression}; const {value_variable} = {value_variable}Raw == null ? {value_variable}Raw : Boolean({value_variable}Raw); __naosSetChildAttr({target}, \"disabled\", {value_variable}); __naosSetChildProp({target}, \"disabled\", {value_variable}, false);"
        );
    }
    if name.starts_with("aria-") {
        return format!(
            "const {value_variable} = {expression}; __naosSetChildAttr({target}, \"{name}\", {value_variable}, false);"
        );
    }
    if name == "value" {
        return format!(
            "const {value_variable} = {expression}; __naosSetChildAttr({target}, \"value\", {value_variable}) || __naosSetChildProp({target}, \"value\", {value_variable} == null ? {value_variable} : {value_variable} === false ? \"\" : String({value_variable}), \"\");"
        );
    }
    format!(
        "const {value_variable} = {expression}; __naosSetChildAttr({target}, \"{name}\", {value_variable}{});",
        child_prop_argument((prop != name).then_some(prop))
    )
}

/// Minimum number of elements in a maximal static subtree before the
/// imperative backend hoists it into a lazily parsed shared `<template>`.
/// A 2-element subtree saves fewer bytes than importing `createTemplate` costs,
/// while 3+ elements shrink both generated JS and bundled output (#453).
const IMPERATIVE_STATIC_TEMPLATE_MIN_ELEMENTS: usize = 3;

fn template_backend_eligibility(
    module: &ComponentModule,
    metadata: Option<&AstMetadata>,
) -> CompilerResult<()> {
    template_element_eligibility(module, &module.template, &[], metadata)
}

fn template_element_eligibility(
    module: &ComponentModule,
    element: &TemplateElement,
    ancestors: &[String],
    metadata: Option<&AstMetadata>,
) -> CompilerResult<()> {
    if element.tag_name == "For" || element.tag_name == "Index" {
        return validate_template_list_span_parent(ancestors, element.span);
    }
    let is_component_element = is_pascal_case_identifier(&element.tag_name);
    let tag_name = if is_component_element {
        let Some(component_import) = module
            .component_imports
            .iter()
            .find(|component_import| component_import.local_name == element.tag_name)
        else {
            return template_backend_ineligible(
                format!(
                    "<{}> is not parser-safe for the template DOM backend yet.",
                    element.tag_name
                ),
                element.span,
            );
        };
        custom_element_tag_for_component(&component_import.imported_name, &module.package)?
    } else {
        element.tag_name.clone()
    };
    if !is_component_element && !is_template_safe_html_tag(&tag_name) {
        return template_backend_ineligible(
            format!(
                "<{}> is not parser-safe for the template DOM backend yet.",
                element.tag_name
            ),
            element.span,
        );
    }
    validate_template_html_nesting(element, &tag_name, ancestors)?;
    for attribute in &element.attributes {
        match attribute {
            TemplateAttribute::Spread { .. } => {}
            TemplateAttribute::Named { name, value } => {
                if name == "ref" || name == "key" || event_name_from_attribute(name).is_some() {
                    continue;
                }
                if matches!(value, AttributeValue::Element(_)) {
                    return template_backend_ineligible(
                        "JSX element attribute values are not eligible for the template DOM backend.",
                        element.span,
                    );
                }
                if matches!(value, AttributeValue::EventHandler(_)) {
                    return template_backend_ineligible(
                        format!("Attribute `{name}` is not a supported event handler."),
                        element.span,
                    );
                }
            }
        }
    }
    let lower_tag = tag_name.to_ascii_lowercase();
    if sole_list_child(element).is_some() {
        if matches!(lower_tag.as_str(), "table" | "colgroup" | "option") {
            return template_backend_ineligible(
                format!(
                    "<{}> cannot hold a direct dynamic list in the template DOM backend.",
                    element.tag_name
                ),
                element.span,
            );
        }
        return Ok(());
    }
    let mut child_ancestors = ancestors.to_owned();
    child_ancestors.push(lower_tag.clone());
    let disallow_text_children = matches!(
        lower_tag.as_str(),
        "table" | "colgroup" | "thead" | "tbody" | "tfoot" | "tr" | "select" | "optgroup"
    );
    for child in &element.children {
        match child {
            TemplateChild::Element(child) => {
                template_element_eligibility(module, child, &child_ancestors, metadata)?;
            }
            TemplateChild::List(_) => {
                validate_template_list_span_parent(&child_ancestors, element.span)?;
            }
            TemplateChild::Expression(expression) => {
                if expression.trim().is_empty() {
                    continue;
                }
                if disallow_text_children {
                    return template_backend_ineligible(
                        format!(
                            "Dynamic text inside <{}> is normalized by HTML template parsing.",
                            element.tag_name
                        ),
                        element.span,
                    );
                }
                validate_child_expression_with_metadata(expression.trim(), element.span, metadata)?;
            }
            TemplateChild::Text(text) => {
                if disallow_text_children && jsx_text_literal(text).is_some() {
                    return template_backend_ineligible(
                        format!(
                            "Text inside <{}> is normalized by HTML template parsing.",
                            element.tag_name
                        ),
                        element.span,
                    );
                }
            }
        }
    }
    Ok(())
}

fn validate_template_list_span_parent(
    ancestors: &[String],
    span: Option<DiagnosticSpan>,
) -> CompilerResult<()> {
    if let Some(parent) = ancestors.last().map(String::as_str)
        && matches!(
            parent,
            "table"
                | "colgroup"
                | "thead"
                | "tbody"
                | "tfoot"
                | "tr"
                | "select"
                | "optgroup"
                | "option"
        )
    {
        return template_backend_ineligible(
            format!(
                "A non-sole dynamic list inside <{parent}> requires a <span> anchor that HTML template parsing would normalize."
            ),
            span,
        );
    }
    Ok(())
}

/// Validates HTML5 tree-construction nesting rules so `template.innerHTML`
/// produces the exact same DOM structure as imperative `createElement` calls.
fn validate_template_html_nesting(
    element: &TemplateElement,
    tag_name: &str,
    ancestors: &[String],
) -> CompilerResult<()> {
    let lower = tag_name.to_ascii_lowercase();
    let parent = ancestors.last().map(String::as_str);

    if is_void_html_element(&lower) && has_significant_children(element) {
        return template_backend_ineligible(
            format!("<{tag_name}> is a void element and cannot have children."),
            element.span,
        );
    }
    if lower == "button" && ancestors.iter().any(|tag| tag == "button") {
        return template_backend_ineligible(
            "Nested <button> elements are normalized by HTML template parsing.",
            element.span,
        );
    }
    if lower == "a" && ancestors.iter().any(|tag| tag == "a") {
        return template_backend_ineligible(
            "Nested <a> elements are normalized by HTML template parsing.",
            element.span,
        );
    }
    if lower == "form" && ancestors.iter().any(|tag| tag == "form") {
        return template_backend_ineligible(
            "Nested <form> elements are ignored by HTML template parsing.",
            element.span,
        );
    }
    if lower == "select" && ancestors.iter().any(|tag| tag == "select") {
        return template_backend_ineligible(
            "Nested <select> elements are normalized by HTML template parsing.",
            element.span,
        );
    }
    if lower == "li" && has_open_template_list_item(ancestors) {
        return template_backend_ineligible(
            "Nested <li> elements without an intervening <ul> or <ol> are normalized by HTML template parsing.",
            element.span,
        );
    }
    if matches!(lower.as_str(), "dd" | "dt")
        && ancestors
            .iter()
            .any(|tag| matches!(tag.as_str(), "dd" | "dt"))
    {
        return template_backend_ineligible(
            "Nested <dd> and <dt> elements are normalized by HTML template parsing.",
            element.span,
        );
    }
    if matches!(lower.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6")
        && ancestors
            .iter()
            .any(|tag| matches!(tag.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6"))
    {
        return template_backend_ineligible(
            "Nested heading elements are normalized by HTML template parsing.",
            element.span,
        );
    }
    if closes_open_p(&lower) && ancestors.iter().any(|tag| tag == "p") {
        return template_backend_ineligible(
            format!("<{tag_name}> inside <p> implicitly closes <p> during HTML template parsing."),
            element.span,
        );
    }

    // Strict table parent-child constraints prevent implicit `<tbody>`
    // insertion and foster parenting.
    match lower.as_str() {
        "caption" | "colgroup" | "thead" | "tbody" | "tfoot" if parent != Some("table") => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> must be a direct child of <table> in the template DOM backend."
                ),
                element.span,
            );
        }
        "col" if parent != Some("colgroup") => {
            return template_backend_ineligible(
                "<col> must be a direct child of <colgroup> in the template DOM backend.",
                element.span,
            );
        }
        "tr" if !matches!(parent, Some("thead" | "tbody" | "tfoot")) => {
            return template_backend_ineligible(
                "<tr> must be a direct child of <thead>, <tbody>, or <tfoot> in the template DOM backend.",
                element.span,
            );
        }
        "td" | "th" if parent != Some("tr") => {
            return template_backend_ineligible(
                format!("<{tag_name}> must be a direct child of <tr> in the template DOM backend."),
                element.span,
            );
        }
        "optgroup" if parent != Some("select") => {
            return template_backend_ineligible(
                "<optgroup> must be a direct child of <select> in the template DOM backend.",
                element.span,
            );
        }
        "option" if !matches!(parent, Some("select" | "optgroup")) => {
            return template_backend_ineligible(
                "<option> must be a direct child of <select> or <optgroup> in the template DOM backend.",
                element.span,
            );
        }
        _ => {}
    }

    // Restrict direct element children of table and select containers.
    match parent {
        Some("table")
            if !matches!(
                lower.as_str(),
                "caption" | "colgroup" | "thead" | "tbody" | "tfoot"
            ) =>
        {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <table> is normalized by HTML template parsing."
                ),
                element.span,
            );
        }
        Some("colgroup") if lower != "col" => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <colgroup> is normalized by HTML template parsing."
                ),
                element.span,
            );
        }
        Some("thead" | "tbody" | "tfoot") if lower != "tr" => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <{}> is normalized by HTML template parsing.",
                    parent.unwrap_or_default()
                ),
                element.span,
            );
        }
        Some("tr") if !matches!(lower.as_str(), "td" | "th") => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <tr> is normalized by HTML template parsing."
                ),
                element.span,
            );
        }
        Some("select") if !matches!(lower.as_str(), "option" | "optgroup" | "hr") => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <select> is normalized by HTML template parsing."
                ),
                element.span,
            );
        }
        Some("optgroup") if lower != "option" => {
            return template_backend_ineligible(
                format!(
                    "<{tag_name}> directly inside <optgroup> is normalized by HTML template parsing."
                ),
                element.span,
            );
        }
        Some("option") => {
            return template_backend_ineligible(
                format!("<{tag_name}> inside <option> is normalized by HTML template parsing."),
                element.span,
            );
        }
        _ => {}
    }

    Ok(())
}

/// HTML start tags that implicitly close an open `<p>` element in HTML5
/// tree construction ("in body" insertion mode).
fn closes_open_p(lower_tag: &str) -> bool {
    matches!(
        lower_tag,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "dd"
            | "details"
            | "dialog"
            | "dir"
            | "div"
            | "dl"
            | "dt"
            | "fieldset"
            | "figcaption"
            | "figure"
            | "footer"
            | "form"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "header"
            | "hgroup"
            | "hr"
            | "li"
            | "listing"
            | "main"
            | "menu"
            | "nav"
            | "ol"
            | "p"
            | "plaintext"
            | "pre"
            | "search"
            | "section"
            | "table"
            | "ul"
            | "xmp"
    )
}

fn has_open_template_list_item(ancestors: &[String]) -> bool {
    ancestors
        .iter()
        .rev()
        .find_map(|tag_name| match tag_name.as_str() {
            "li" => Some(true),
            "ol" | "ul" => Some(false),
            _ => None,
        })
        .unwrap_or(false)
}

fn template_backend_ineligible(
    message: impl Into<String>,
    span: Option<DiagnosticSpan>,
) -> CompilerResult<()> {
    Err(unsupported_with_code_at(
        DIAGNOSTIC_CODE_TEMPLATE_BACKEND_INELIGIBLE,
        message,
        "Use domBackend: `auto` or `imperative`, or simplify the complete component shape.",
        span,
    ))
}

fn is_template_safe_html_tag(tag_name: &str) -> bool {
    matches!(
        tag_name,
        "a" | "abbr"
            | "address"
            | "article"
            | "aside"
            | "b"
            | "blockquote"
            | "br"
            | "button"
            | "caption"
            | "cite"
            | "code"
            | "col"
            | "colgroup"
            | "data"
            | "dd"
            | "details"
            | "dfn"
            | "dialog"
            | "div"
            | "dl"
            | "dt"
            | "em"
            | "fieldset"
            | "figcaption"
            | "figure"
            | "footer"
            | "form"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "header"
            | "hgroup"
            | "hr"
            | "i"
            | "img"
            | "input"
            | "kbd"
            | "label"
            | "legend"
            | "li"
            | "main"
            | "mark"
            | "menu"
            | "meter"
            | "nav"
            | "ol"
            | "optgroup"
            | "option"
            | "output"
            | "p"
            | "progress"
            | "q"
            | "s"
            | "samp"
            | "search"
            | "section"
            | "select"
            | "slot"
            | "small"
            | "span"
            | "strong"
            | "sub"
            | "summary"
            | "sup"
            | "table"
            | "tbody"
            | "td"
            | "tfoot"
            | "th"
            | "thead"
            | "time"
            | "tr"
            | "u"
            | "ul"
            | "var"
            | "wbr"
    ) || is_valid_custom_element_name(tag_name)
}

fn is_void_html_element(tag_name: &str) -> bool {
    matches!(
        tag_name.to_ascii_lowercase().as_str(),
        "area"
            | "base"
            | "basefont"
            | "bgsound"
            | "br"
            | "col"
            | "embed"
            | "frame"
            | "hr"
            | "img"
            | "input"
            | "keygen"
            | "link"
            | "meta"
            | "param"
            | "source"
            | "track"
            | "wbr"
    )
}

#[cfg(test)]
mod attribute_tests;
#[cfg(test)]
mod control_flow_tests;
#[cfg(test)]
mod form_action_tests;
#[cfg(test)]
mod html_text_tests;
#[cfg(test)]
mod hydration_marker_tests;
#[cfg(test)]
mod row_event_tests;

#[cfg(test)]
mod output_gap_tests;

/// How the HTML parser reads the content of an element whose children must be
/// a single text node for hydration to line up with the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TextOnlyKind {
    /// Raw text: no entity decoding, ends at the matching end tag.
    RawText(&'static str),
    /// Entity-escaped text: RCDATA (`<textarea>`, `<title>`), and
    /// `<noscript>`, which is raw text with scripting enabled but ordinary
    /// HTML with scripting disabled, so its text must be escaped either way.
    Escaped(&'static str),
    /// SVG `<style>`/`<script>`: parsed as foreign content, but only direct
    /// text children count as the sheet or script.
    ForeignText,
}

/// Whether a tag opens an `<svg>` root. The HTML parser lowercases tag names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ElementNamespace {
    Html,
    Svg,
    MathMl,
}

/// How the HTML parser reads the children of the current element with
/// respect to `<math>` (#372).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MathChildren {
    /// Not MathML content.
    Outside,
    /// MathML content: elements are MathML.
    Inside,
    /// Children of `<annotation-xml>`, where `<svg>` starts SVG content.
    AnnotationXml,
    /// Children of a token element (`<mi>`, `<mtext>`, ...): HTML, except
    /// `<mglyph>` and `<malignmark>`.
    TokenElement,
}

/// How the children of the MathML element `tag_name` are parsed. Token
/// elements (`<mi>`, `<mtext>`, ...) and an `<annotation-xml>` with an HTML
/// encoding are integration points whose children are HTML.
fn math_children_of(tag_name: &str, element: &TemplateElement) -> MathChildren {
    match tag_name.to_ascii_lowercase().as_str() {
        "mi" | "mo" | "mn" | "ms" | "mtext" => MathChildren::TokenElement,
        "annotation-xml" => {
            let html_encoding =
                static_string_attribute(element, "encoding").is_some_and(|encoding| {
                    encoding.eq_ignore_ascii_case("text/html")
                        || encoding.eq_ignore_ascii_case("application/xhtml+xml")
                });
            if html_encoding {
                MathChildren::Outside
            } else {
                MathChildren::AnnotationXml
            }
        }
        _ => MathChildren::Inside,
    }
}

fn is_svg_root(tag_name: &str) -> bool {
    tag_name.eq_ignore_ascii_case("svg")
}

/// Start tags that make the HTML parser leave foreign content: it pops back
/// to the nearest HTML element or integration point and reprocesses the tag
/// as HTML. `<font>` only breaks out with `color`, `face` or `size`; a spread
/// could add those, so it counts too.
fn breaks_out_of_foreign_content(lower_tag_name: &str, element: &TemplateElement) -> bool {
    match lower_tag_name {
        "b" | "big" | "blockquote" | "body" | "br" | "center" | "code" | "dd" | "div" | "dl"
        | "dt" | "em" | "embed" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "head" | "hr" | "i"
        | "img" | "li" | "listing" | "menu" | "meta" | "nobr" | "ol" | "p" | "pre" | "ruby"
        | "s" | "small" | "span" | "strong" | "strike" | "sub" | "sup" | "table" | "tt" | "u"
        | "ul" | "var" => true,
        "font" => element.attributes.iter().any(|attribute| match attribute {
            TemplateAttribute::Named { name, .. } => ["color", "face", "size"]
                .iter()
                .any(|breaking| name.eq_ignore_ascii_case(breaking)),
            TemplateAttribute::Spread { .. } => true,
        }),
        _ => false,
    }
}

/// HTML element names the parser's "reset the insertion mode appropriately"
/// algorithm switches on.
fn is_insertion_mode_reset_name(lower_tag_name: &str) -> bool {
    matches!(
        lower_tag_name,
        "select"
            | "td"
            | "th"
            | "tr"
            | "tbody"
            | "thead"
            | "tfoot"
            | "caption"
            | "colgroup"
            | "table"
            | "template"
            | "head"
            | "body"
            | "frameset"
            | "html"
    )
}

/// Inside a `<template>`, a `<col>` switches the parser to the "in column
/// group" insertion mode, which drops every later start tag other than
/// `<col>` and `<template>`: a dropped `<style>` would leave its raw text to
/// be parsed as markup. PascalCase tags are components that render as custom
/// elements, never as native `<col>` or `<template>`.
fn validate_template_column_children(element: &TemplateElement) -> CompilerResult<()> {
    let mut after_column = false;
    for child in &element.children {
        let allowed = match child {
            TemplateChild::Element(child) => {
                let is_native = !is_pascal_case_identifier(&child.tag_name);
                let is_column = is_native && child.tag_name.eq_ignore_ascii_case("col");
                if is_column {
                    after_column = true;
                }
                is_column || (is_native && child.tag_name.eq_ignore_ascii_case("template"))
            }
            TemplateChild::Text(text) => jsx_text_literal(text).is_none_or(|text| {
                text.chars()
                    .all(|character| character.is_ascii_whitespace())
            }),
            TemplateChild::Expression(expression) => expression.trim().is_empty(),
            TemplateChild::List(_) => false,
        };
        if after_column && !allowed {
            return Err(unsupported_at(
                "A <template> that holds <col> can only hold <col> and <template> after it.",
                element.span,
            ));
        }
    }
    Ok(())
}

/// Whether the children of an SVG element are parsed as HTML. These are the
/// SVG HTML integration points of the HTML parser.
fn is_svg_html_integration_point(tag_name: &str) -> bool {
    matches!(
        tag_name.to_ascii_lowercase().as_str(),
        "foreignobject" | "desc" | "title"
    )
}

fn text_only_element_kind(tag_name: &str, is_svg_element: bool) -> Option<TextOnlyKind> {
    let tag_name = tag_name.to_ascii_lowercase();
    if is_svg_element {
        return matches!(tag_name.as_str(), "style" | "script")
            .then_some(TextOnlyKind::ForeignText);
    }
    match tag_name.as_str() {
        "textarea" => Some(TextOnlyKind::Escaped("textarea")),
        "title" => Some(TextOnlyKind::Escaped("title")),
        "noscript" => Some(TextOnlyKind::Escaped("noscript")),
        "style" => Some(TextOnlyKind::RawText("style")),
        "script" => Some(TextOnlyKind::RawText("script")),
        "xmp" => Some(TextOnlyKind::RawText("xmp")),
        "iframe" => Some(TextOnlyKind::RawText("iframe")),
        "noembed" => Some(TextOnlyKind::RawText("noembed")),
        "noframes" => Some(TextOnlyKind::RawText("noframes")),
        _ => None,
    }
}

fn children_are_text_only(children: &[TemplateChild]) -> bool {
    children
        .iter()
        .all(|child| matches!(child, TemplateChild::Text(_) | TemplateChild::Expression(_)))
}

fn has_significant_children(element: &TemplateElement) -> bool {
    element.children.iter().any(|child| match child {
        TemplateChild::Text(text) => jsx_text_literal(text).is_some(),
        TemplateChild::Expression(expression) => !expression.trim().is_empty(),
        TemplateChild::Element(_) | TemplateChild::List(_) => true,
    })
}

fn template_attribute_requires_hole(attribute: &TemplateAttribute) -> bool {
    match attribute {
        TemplateAttribute::Spread { .. } => true,
        TemplateAttribute::Named { name, value } => {
            name != "key"
                && (name == "ref"
                    || event_name_from_attribute(name).is_some()
                    || matches!(value, AttributeValue::Expression(_)))
        }
    }
}

fn template_attribute_is_key(attribute: &TemplateAttribute) -> bool {
    matches!(attribute, TemplateAttribute::Named { name, .. } if name == "key")
}

fn static_style_object_entries_with_metadata(
    expression: &str,
    metadata: Option<&AstMetadata>,
) -> Option<Vec<(String, String)>> {
    if let Some(cached) = metadata.and_then(|meta| meta.style_entries.get(expression)) {
        return cached.clone();
    }
    static_style_object_entries(expression)
}

pub(crate) fn static_style_object_entries_from_ast(
    source: &str,
    erasure: &TypeErasurePlan,
    expression: &Expression<'_>,
) -> Option<Vec<(String, String)>> {
    let mut current = expression;
    while let Expression::ParenthesizedExpression(inner) = current {
        current = &inner.expression;
    }
    let Expression::ObjectExpression(object) = current else {
        return None;
    };
    let mut entries: Vec<(String, String)> = Vec::new();
    for property in &object.properties {
        let ObjectPropertyKind::ObjectProperty(property) = property else {
            return None;
        };
        if property.key.is_computed() {
            return None;
        }
        let key = match &property.key {
            PropertyKey::StaticIdentifier(identifier) => identifier.name.as_str(),
            PropertyKey::StaticStringLiteral(value) => value.value.as_str()?,
            _ => return None,
        };
        if key.is_empty() || entries.iter().any(|(existing, _)| existing == key) {
            return None;
        }
        let span = property.value.span();
        let start = span.start as usize;
        let end = span.end as usize;
        if end > source.len() || start > end {
            return None;
        }
        let value = erasure.slice(source, start, end);
        entries.push((key.to_owned(), value.into_owned()));
    }
    let standard_properties = entries
        .iter()
        .filter(|(property, _)| !property.starts_with("--"))
        .count();
    (!entries.is_empty() && standard_properties <= 1).then_some(entries)
}

/// Splits `{ "--x": a, color: b }` into `(property, value source)` pairs when
/// every key is static, unique and non-empty and there are no spreads,
/// methods or accessors. Anything else keeps the generic runtime path.
///
/// Per-property writes skip unchanged values, so two standard properties
/// that overlap (`border` and `borderColor`, `margin` and `marginInlineStart`,
/// aliases) could resolve differently from re-applying the whole object in
/// authored order. Custom properties never overlap, so at most one standard
/// property may join them on this path.
fn static_style_object_entries(expression: &str) -> Option<Vec<(String, String)>> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, expression, SourceType::tsx())
        .parse_expression()
        .ok()?;
    static_style_object_entries_from_ast(expression, &TypeErasurePlan::default(), &parsed)
}

/// The action a `<form action={...}>` holds until the client sets the real
/// one. Submitting to a `javascript:` URL sends no form data with either
/// method, and the throw keeps the page as it is (#403).
const FORM_ACTION_GUARD: &str =
    "javascript:throw new Error('Naos form submitted before its action was ready')";

/// The expression of a braced `action` on a native `<form>`, which the client
/// dispatches at runtime (string URL or Naos form action).
fn braced_form_action<'a>(
    element: &TemplateElement,
    attribute: &'a TemplateAttribute,
) -> Option<&'a str> {
    if element.tag_name != "form" {
        return None;
    }
    match attribute {
        TemplateAttribute::Named {
            name,
            value: AttributeValue::Expression(expression),
        } if name == "action" => Some(expression),
        _ => None,
    }
}

/// Whether the compiler may set a `<form>`'s `method`: the author wrote none
/// and no spread can supply one.
fn form_method_is_implicit(element: &TemplateElement) -> bool {
    !has_spread_attribute(element)
        && !element.attributes.iter().any(|attribute| {
            matches!(attribute, TemplateAttribute::Named { name, .. } if name.eq_ignore_ascii_case("method"))
        })
}

pub(crate) fn has_spread_attribute(element: &TemplateElement) -> bool {
    element
        .attributes
        .iter()
        .any(|attribute| matches!(attribute, TemplateAttribute::Spread { .. }))
}

pub(crate) fn validate_child_expression_ast(
    expression: &JSXExpression<'_>,
    span: Option<DiagnosticSpan>,
) -> CompilerResult<()> {
    let Some(expr) = expression.as_expression() else {
        return Ok(());
    };
    let mut shape = ChildExpressionJsxShape::default();
    shape.visit_expression(expr);
    validate_child_expression_shape(&shape, span)
}

fn validate_child_expression_with_metadata(
    expression: &str,
    span: Option<DiagnosticSpan>,
    metadata: Option<&AstMetadata>,
) -> CompilerResult<()> {
    if metadata.is_some_and(|meta| meta.validated_child_expressions.contains(expression)) {
        return Ok(());
    }
    validate_child_expression(expression, span)
}

fn validate_child_expression(expression: &str, span: Option<DiagnosticSpan>) -> CompilerResult<()> {
    let shape = child_expression_jsx_shape(expression);
    validate_child_expression_shape(&shape, span)
}

fn validate_child_expression_shape(
    shape: &ChildExpressionJsxShape,
    span: Option<DiagnosticSpan>,
) -> CompilerResult<()> {
    if !shape.contains_jsx {
        return Ok(());
    }
    if shape.maps {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
            "Unsupported JSX array mapping. Use items().map((item) => <Row key={item.id} />) with a JSX element expression body.",
            DIAGNOSTIC_HINT_LISTS,
            span,
        ));
    }
    if shape.is_conditional {
        return Err(unsupported_with_code_at(
            DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
            "Conditional JSX expressions are not supported. Use explicit <Show> or <Switch>/<Match> control-flow primitives.",
            DIAGNOSTIC_HINT_CONDITIONAL_JSX,
            span,
        ));
    }
    Err(unsupported_at(
        "JSX expression children are not supported outside explicit compiler primitives.",
        span,
    ))
}

/// Where a child expression contains JSX, and how it is used. `maps` and
/// `is_conditional` are set only for JSX inside a `.map()` call or a
/// conditional/logical expression.
#[derive(Default)]
struct ChildExpressionJsxShape {
    contains_jsx: bool,
    maps: bool,
    is_conditional: bool,
    map_depth: usize,
    conditional_depth: usize,
}

impl ChildExpressionJsxShape {
    fn found_jsx(&mut self) {
        self.contains_jsx = true;
        self.maps |= self.map_depth > 0;
        self.is_conditional |= self.conditional_depth > 0;
    }
}

/// Finds JSX in a child expression from its OXC AST, so comparisons such as
/// `n()<max` and strings such as `"a</b>"` are not mistaken for tags.
fn child_expression_jsx_shape(expression: &str) -> ChildExpressionJsxShape {
    if !expression.contains('<') {
        return ChildExpressionJsxShape::default();
    }
    let allocator = Allocator::default();
    let Ok(parsed) = Parser::new(&allocator, expression, SourceType::tsx()).parse_expression()
    else {
        // Expressions come from OXC source spans, so this is a fallback only.
        let contains_jsx = contains_jsx_tag_start(expression);
        return ChildExpressionJsxShape {
            contains_jsx,
            maps: contains_jsx && expression.contains(".map("),
            is_conditional: contains_jsx
                && (expression.contains('?')
                    || expression.contains("&&")
                    || expression.contains("||")),
            ..ChildExpressionJsxShape::default()
        };
    };
    let mut shape = ChildExpressionJsxShape::default();
    shape.visit_expression(&parsed);
    shape
}

impl<'a> Visit<'a> for ChildExpressionJsxShape {
    fn visit_jsx_element(&mut self, _element: &oxc_ast::ast::JSXElement<'a>) {
        self.found_jsx();
    }

    fn visit_jsx_fragment(&mut self, _fragment: &oxc_ast::ast::JSXFragment<'a>) {
        self.found_jsx();
    }

    fn visit_conditional_expression(
        &mut self,
        expression: &oxc_ast::ast::ConditionalExpression<'a>,
    ) {
        self.conditional_depth += 1;
        walk::walk_conditional_expression(self, expression);
        self.conditional_depth -= 1;
    }

    fn visit_logical_expression(&mut self, expression: &oxc_ast::ast::LogicalExpression<'a>) {
        self.conditional_depth += 1;
        walk::walk_logical_expression(self, expression);
        self.conditional_depth -= 1;
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let maps = matches!(
            &call.callee,
            Expression::StaticMemberExpression(member) if member.property.name == "map"
        );
        self.map_depth += usize::from(maps);
        walk::walk_call_expression(self, call);
        self.map_depth -= usize::from(maps);
    }
}

fn contains_jsx_tag_start(expression: &str) -> bool {
    let mut chars = expression.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '<' {
            continue;
        }
        let Some(next) = chars.peek().copied() else {
            continue;
        };
        if next == '/' || next.is_ascii_alphabetic() {
            return true;
        }
    }
    false
}

/// Normalized value of a JSX text child, or `None` when it is only
/// whitespace.
///
/// JSX text is always literal. OXC already splits `{expression}` children into
/// [`TemplateChild::Expression`], so any brace left here was written as an
/// entity (`&#123;`, `&lbrace;`) and must stay text.
/// JSX text as it renders. Lowering already applied the JSX whitespace
/// rules (#223), so the text is used as written.
fn jsx_text_literal(text: &str) -> Option<String> {
    (!text.is_empty()).then(|| text.to_owned())
}

/// Returns the body of an authored callback arrow for dependency analysis:
/// the returned expression, or the statements inside the braces.
///
/// The body is analyzed as top-level statements, which the dependency visitor
/// scopes like a block. Falls back to the whole callback.
fn callback_body_source(callback: &str) -> &str {
    let allocator = Allocator::default();
    let Ok(parsed) = Parser::new(&allocator, callback, SourceType::tsx()).parse_expression() else {
        return callback;
    };
    let Expression::ArrowFunctionExpression(arrow) = parsed.without_parentheses() else {
        return callback;
    };
    if let Some(expression) = arrow.get_expression() {
        let span = expression.span();
        return &callback[span.start as usize..span.end as usize];
    }
    let span = arrow.body.span();
    let body = &callback[span.start as usize..span.end as usize];
    body.strip_prefix('{')
        .and_then(|body| body.strip_suffix('}'))
        .unwrap_or(body)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct HandlerMeta {
    pub(crate) takes_signal: bool,
    pub(crate) call_shape: HandlerCallShape,
    pub(crate) is_arrow: bool,
}

pub(crate) fn handler_meta_from_ast(expression: &Expression<'_>) -> HandlerMeta {
    HandlerMeta {
        takes_signal: handler_takes_signal_from_ast(expression),
        call_shape: handler_call_shape_from_ast(expression),
        is_arrow: matches!(
            expression.without_parentheses(),
            Expression::ArrowFunctionExpression(_)
        ),
    }
}

fn handler_body_with_metadata(
    expression: &str,
    signal_argument: Option<&str>,
    metadata: Option<&AstMetadata>,
) -> String {
    let arguments = signal_argument.map_or_else(
        || "__naosEvent".to_owned(),
        |signal| format!("__naosEvent, {signal}"),
    );
    let shape = metadata
        .and_then(|meta| {
            meta.handler_meta
                .get(expression)
                .or_else(|| meta.handler_meta.get(expression.trim()))
        })
        .map_or_else(
            || handler_call_shape(expression.trim()),
            |meta| meta.call_shape,
        );
    let body_expr = if metadata.is_some() {
        expression
    } else {
        expression.trim()
    };
    match shape {
        HandlerCallShape::Bare => format!("{body_expr}({arguments});"),
        HandlerCallShape::WrappedCall => format!("({body_expr}({arguments}));"),
        // Conditionals, logical operators, `async function`, `as` casts, and
        // every other expression must be evaluated before the call.
        HandlerCallShape::WrappedCallee => format!("({body_expr})({arguments});"),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HandlerCallShape {
    /// `save(args);`
    Bare,
    /// `(function () {}.bind(null)(args));`
    WrappedCall,
    /// `(busy() ? cancel : save)(args);`
    WrappedCallee,
}

fn handler_call_shape_from_ast(expression: &Expression<'_>) -> HandlerCallShape {
    let mut current = expression;
    let mut appendable = false;
    loop {
        current = match current {
            Expression::Identifier(_) | Expression::ThisExpression(_) => {
                return HandlerCallShape::Bare;
            }
            Expression::StaticMemberExpression(member) => &member.object,
            Expression::ComputedMemberExpression(member) => &member.object,
            Expression::PrivateFieldExpression(member) => &member.object,
            Expression::CallExpression(call) => &call.callee,
            Expression::TSNonNullExpression(assertion) => &assertion.expression,
            Expression::TSInstantiationExpression(instantiation) => &instantiation.expression,
            Expression::ChainExpression(chain) => match &chain.expression {
                ChainElement::CallExpression(call) => &call.callee,
                ChainElement::TSNonNullExpression(assertion) => &assertion.expression,
                ChainElement::StaticMemberExpression(member) => &member.object,
                ChainElement::ComputedMemberExpression(member) => &member.object,
                ChainElement::PrivateFieldExpression(member) => &member.object,
            },
            _ if appendable => return HandlerCallShape::WrappedCall,
            _ => return HandlerCallShape::WrappedCallee,
        };
        appendable = true;
    }
}

/// Decides how to call an authored handler expression.
///
/// Identifiers, member accesses, calls, optional chains, `!` assertions, and
/// `<T>` instantiations take `(args)` appended as-is: the call binds to the
/// whole expression and an optional chain keeps its short-circuit. When such
/// a chain does not start with an identifier or `this` (for example
/// `function () {}.bind(null)`), the whole call is parenthesized so the
/// statement does not start with `function`, `class`, or `{`.
fn handler_call_shape(expression: &str) -> HandlerCallShape {
    let allocator = Allocator::default();
    let Ok(parsed) = Parser::new(&allocator, expression, SourceType::tsx()).parse_expression()
    else {
        return HandlerCallShape::WrappedCallee;
    };
    if parsed.span().end as usize != expression.len() {
        return HandlerCallShape::WrappedCallee;
    }
    handler_call_shape_from_ast(&parsed)
}

fn handler_is_arrow_function(expression: &str, metadata: Option<&AstMetadata>) -> bool {
    if let Some(meta) = metadata.and_then(|meta| {
        meta.handler_meta
            .get(expression)
            .or_else(|| meta.handler_meta.get(expression.trim()))
    }) {
        return meta.is_arrow;
    }
    let allocator = Allocator::default();
    Parser::new(&allocator, expression.trim(), SourceType::tsx())
        .parse_expression()
        .is_ok_and(|expression| {
            matches!(
                expression.without_parentheses(),
                Expression::ArrowFunctionExpression(_)
            )
        })
}

fn handler_takes_signal_with_metadata(expression: &str, metadata: Option<&AstMetadata>) -> bool {
    if let Some(meta) = metadata.and_then(|meta| {
        meta.handler_meta
            .get(expression)
            .or_else(|| meta.handler_meta.get(expression.trim()))
    }) {
        return meta.takes_signal;
    }
    handler_takes_signal(expression.trim())
}

fn handler_takes_signal_from_ast(expression: &Expression<'_>) -> bool {
    let mut expression = expression;
    while let Expression::ParenthesizedExpression(parenthesized) = expression {
        expression = &parenthesized.expression;
    }
    match expression {
        Expression::ArrowFunctionExpression(function) => {
            function.params.items.len() > 1 || function.params.rest.is_some()
        }
        Expression::FunctionExpression(function) => {
            if function.params.items.len() > 1 || function.params.rest.is_some() {
                return true;
            }
            let mut visitor = ArgumentsVisitor::default();
            visitor.visit_function(function, ScopeFlags::Function);
            visitor.found
        }
        _ => true,
    }
}

/// Returns whether an authored event handler can observe the invocation-scoped
/// abort signal that generated listeners pass as the second argument.
///
/// Only inline arrow and function expressions with at most one parameter (and,
/// for `function` bodies, no `arguments` or `eval` reference) are proven not to
/// read it. Arrow functions have no own `arguments`, so the same check is not
/// needed for them.
/// Handler references such as `onClick={save}` keep the signal because their
/// arity is unknown here.
fn handler_takes_signal(expression: &str) -> bool {
    let allocator = Allocator::default();
    let Ok(expression) =
        Parser::new(&allocator, expression.trim(), SourceType::tsx()).parse_expression()
    else {
        return true;
    };
    handler_takes_signal_from_ast(&expression)
}

#[derive(Default)]
struct ArgumentsVisitor {
    found: bool,
}

impl<'a> Visit<'a> for ArgumentsVisitor {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        // A direct `eval` can read `arguments` from source text.
        self.found |= identifier.name == "arguments" || identifier.name == "eval";
    }
}

/// Parameter list of a generated listener wrapper. One parameter tells the
/// runtime `listen()` helper to skip the per-invocation abort controller.
/// The event parameter uses a reserved name so a prop, state, or other
/// binding called `event` can share the listener scope.
fn listener_parameters(takes_signal: bool) -> &'static str {
    if takes_signal {
        "(__naosEvent, __naosEventSignal)"
    } else {
        "(__naosEvent)"
    }
}

fn split_top_level_commas(source: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut depth = 0usize;
    let mut in_string: Option<char> = None;
    let mut escaped = false;

    for (index, ch) in source.char_indices() {
        if let Some(quote) = in_string {
            if escaped {
                escaped = false;
                continue;
            }
            if ch == '\\' {
                escaped = true;
                continue;
            }
            if ch == quote {
                in_string = None;
            }
            continue;
        }

        if matches!(ch, '"' | '\'' | '`') {
            in_string = Some(ch);
            continue;
        }

        if matches!(ch, '(' | '[' | '{') {
            depth += 1;
        } else if matches!(ch, ')' | ']' | '}') {
            depth = depth.saturating_sub(1);
        } else if ch == ',' && depth == 0 {
            parts.push(&source[start..index]);
            start = index + ch.len_utf8();
        }
    }

    if start <= source.len() {
        parts.push(&source[start..]);
    }
    parts
}

fn is_identifier(source: &str) -> bool {
    let mut chars = source.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || matches!(first, '_' | '$')) {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '$'))
}

fn find_matching_delimiter(
    source: &str,
    open_index: usize,
    open: char,
    close: char,
) -> CompilerResult<usize> {
    let mut depth = 0usize;
    let mut in_string: Option<char> = None;
    let mut escaped = false;

    for (offset, ch) in source[open_index..].char_indices() {
        let absolute = open_index + offset;
        if let Some(quote) = in_string {
            if escaped {
                escaped = false;
                continue;
            }
            if ch == '\\' {
                escaped = true;
                continue;
            }
            if ch == quote {
                in_string = None;
            }
            continue;
        }

        if matches!(ch, '"' | '\'' | '`') {
            in_string = Some(ch);
            continue;
        }

        if ch == open {
            depth += 1;
        } else if ch == close {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return Ok(absolute);
            }
        }
    }

    Err(unsupported("source contains an unmatched delimiter."))
}

fn binding_names(module: &ComponentModule) -> Vec<String> {
    binding_names_with_refs(module, &[])
}

fn binding_names_with_refs(module: &ComponentModule, ref_names: &[String]) -> Vec<String> {
    let mut names = module
        .props
        .iter()
        .map(|prop| prop.local_name.clone())
        .chain(module.states.iter().map(|state| state.local_name.clone()))
        .chain(
            module
                .computed
                .iter()
                .map(|computed| computed.local_name.clone()),
        )
        .chain(
            module
                .keyed_selectors
                .iter()
                .map(|selector| selector.local_name.clone()),
        )
        .chain(
            module
                .form_controls
                .first()
                .map(|form| form.local_name.clone()),
        )
        .chain(module.events.iter().map(|event| event.local_name.clone()))
        .collect::<Vec<_>>();
    names.extend(ref_names.iter().cloned());
    if module.uses_host_helpers {
        names.push("host".to_owned());
    }
    if let Some(clx_local) = &module.clx_local {
        names.push(clx_local.clone());
    }
    names
}

fn is_ref_callback_expression(expression: &str) -> bool {
    let trimmed = expression.trim();
    trimmed.contains("=>")
}

fn escape_js_string(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
}

/// Escapes `value` for a one-line template literal whose cooked string equals it.
fn escape_js_template_literal(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('`', "\\`")
        .replace("${", "\\${")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
}

fn attribute_name_for_element(name: &str, is_component_element: bool) -> String {
    if is_component_element && !name.starts_with("data-") && !name.starts_with("aria-") {
        return kebab_case_identifier(name);
    }
    name.to_owned()
}

fn format_error(error: std::fmt::Error) -> CompilerError {
    unsupported(format!("Failed to generate component source: {error}"))
}

#[cfg(test)]
mod dependency_tests {
    use super::{CodeGenerator, identifier_uses};
    use crate::model::PackageContext;
    use crate::parse::analyze_component_module;

    #[test]
    fn light_dom_styles_should_adopt_into_the_root_node() {
        let source = "export const options = { styles: [\":x-light-probe { display: block; }\"] }\n\nexport function LightProbe() {\n  return <span>Light</span>\n}\n";
        let package = PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        };
        let mut module = analyze_component_module(source, "light-probe.wc.tsx", &package)
            .expect("light probe should analyze");
        // The public v0.1 API rejects `shadow: false`; this exercises the
        // internal light-DOM branch so styles are never dropped silently.
        module.options.shadow = false;
        let code = CodeGenerator::new(&module, None)
            .generate(&module.template)
            .expect("light probe should generate");

        assert!(code.contains("shadow: false,"));
        assert!(code.contains("__naosLazySheet([\":x-light-probe { display: block; }\"])"));
        assert!(code.contains("styles: __naosComponentStyles,"));
        assert!(!code.contains("adoptedStyleSheets"));
    }

    #[test]
    fn ast_dependency_visitor_parses_effect_block_bodies() {
        let identifiers = identifier_uses(
            r#"{
                const runs = Number(document.body.dataset.runs ?? "0") + 1;
                document.body.dataset.value = String(primary());
            }"#,
        )
        .expect("valid effect block should parse");

        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "primary" && identifier.is_call)
        );
    }

    #[test]
    fn ast_dependency_visitor_ignores_lexically_shadowed_callback_bindings() {
        let identifiers = identifier_uses(
            r#"items().map(({ count }) => `${count}-${label}-${/a{2}/.test(note)}`)"#,
        )
        .expect("valid JavaScript expression should parse");

        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "items" && identifier.is_call)
        );
        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "label" && !identifier.is_call)
        );
        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "note" && !identifier.is_call)
        );
        assert!(
            !identifiers
                .iter()
                .any(|identifier| identifier.name == "count")
        );
        assert!(
            !identifiers
                .iter()
                .any(|identifier| identifier.name == "test")
        );
    }

    #[test]
    fn ast_dependency_visitor_reads_every_statement_of_an_effect_body() {
        let identifiers = identifier_uses(
            "console.info(\"first\");\n// comment\ndocument.body.dataset.label = `${label()}`;",
        )
        .expect("valid effect statements should parse");

        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "label" && identifier.is_call)
        );
    }

    #[test]
    fn ast_dependency_visitor_reads_effect_bodies_that_return_a_cleanup() {
        let identifiers = identifier_uses("count();\nconst seen = other();\nreturn () => seen;")
            .expect("effect bodies with a cleanup return should parse");

        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "other" && identifier.is_call)
        );
    }

    #[test]
    fn ast_dependency_visitor_ignores_classic_function_callback_bindings() {
        let identifiers = identifier_uses(
            r#"items().map(function countMapper(count) { return `${count}-${label}`; })"#,
        )
        .expect("valid JavaScript expression should parse");

        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "items" && identifier.is_call)
        );
        assert!(
            identifiers
                .iter()
                .any(|identifier| identifier.name == "label" && !identifier.is_call)
        );
        assert!(
            !identifiers
                .iter()
                .any(|identifier| identifier.name == "count")
        );
    }
}
