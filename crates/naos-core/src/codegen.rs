use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    ArrowFunctionExpression, CallExpression, ChainElement, Expression, Function,
    IdentifierReference, JSXExpression, ObjectPropertyKind, PropertyKey, PropertyKind,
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
    DIAGNOSTIC_HINT_LISTS, DIAGNOSTIC_HINT_SHOW, DIAGNOSTIC_HINT_SWITCH, dsd_input, unsupported,
    unsupported_at, unsupported_with_code, unsupported_with_code_at,
};
use crate::model::{
    AttributeValue, ComponentModule, ComputedDefinition, DeclarativeShadowDomRenderResult,
    DiagnosticSpan, EventDefinition, FormControlDefinition, KeyedSelectorDefinition,
    PackageContext, PropDefinition, PropKind, TemplateAttribute, TemplateChild, TemplateElement,
    TemplateList, TemplateListKey, TemplateListKind, TemplateListMotion, TemplateListVirtual,
    TemplateListVirtualAnchor, TemplateListVirtualLayout, TemplateListVirtualScaled,
    TemplateListVirtualScroller, TransformResult,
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
mod static_eval;

#[cfg(test)]
use dependencies::identifier_uses;
use dependencies::{
    DependencyCache, effect_dependencies, expression_dependencies,
    expression_dependencies_without_keyed_selectors,
};
pub(crate) use dependencies::{
    IdentifierUse, identifier_uses_from_arguments, identifier_uses_from_expression,
    identifier_uses_from_statements,
};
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
            let mut imperative_generator = CodeGenerator::new(module, metadata);
            imperative_generator.generate(&module.template)?
        }
        DomBackend::Template => {
            template_backend_eligibility(module, metadata)?;
            let mut template_generator = CodeGenerator::with_template_backend(module, metadata);
            template_generator.generate(&module.template)?
        }
        DomBackend::Auto => {
            let mut imperative_generator = CodeGenerator::new(module, metadata);
            let imperative_code = imperative_generator.generate(&module.template)?;
            match template_backend_eligibility(module, metadata) {
                Ok(()) => {
                    let mut template_generator = CodeGenerator::with_template_backend_and_cache(
                        module,
                        metadata,
                        imperative_generator.dependency_cache,
                    );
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
    renderer.hydrated_fields = hydrated_fields(&analyzed.module);
    renderer.render(&analyzed.module.template)
}

/// The node and text fields a client build of `module` resolves during
/// hydration, with either DOM backend: the prerender marks only these.
/// Computed in a direct `O(nodes)` walk over `module.template` instead of
/// running full client JS code generation.
fn hydrated_fields(module: &ComponentModule) -> Option<BTreeSet<String>> {
    let mut collector = HydratedFieldsCollector::new(module);
    collector.visit_element(&module.template).ok()?;
    Some(collector.fields)
}

struct HydratedFieldsCollector<'a> {
    module: &'a ComponentModule,
    next_node_index: usize,
    next_text_index: usize,
    svg_children: bool,
    ancestors: Vec<HydratedAncestor>,
    fields: BTreeSet<String>,
}

struct HydratedAncestor {
    tag_name: String,
    field: String,
    static_role: Option<String>,
    has_aria_rowcount: bool,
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

    fn mark_virtual_table_ancestor(&mut self, config: &TemplateListVirtual) {
        let Some(parent) = self.ancestors.last() else {
            return;
        };
        let parent_role = parent.static_role.as_deref();
        let is_table_body_or_grid = matches!(parent.tag_name.as_str(), "tbody" | "table")
            || matches!(
                parent_role,
                Some("grid" | "table" | "treegrid" | "rowgroup")
            );
        if !is_table_body_or_grid {
            let _ = config;
            return;
        }
        if let Some(table_ancestor) = self.ancestors.iter().rev().find(|ancestor| {
            is_table_or_grid_container(&ancestor.tag_name, ancestor.static_role.as_deref())
        }) && !table_ancestor.has_aria_rowcount
        {
            self.fields.insert(table_ancestor.field.clone());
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

        let lower_tag = tag_name.to_ascii_lowercase();
        let static_role = static_string_attribute(element, "role");
        let has_aria_rowcount = element_has_named_attribute(element, "aria-rowcount");
        self.ancestors.push(HydratedAncestor {
            tag_name: lower_tag,
            field: field.clone(),
            static_role,
            has_aria_rowcount,
        });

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
        if let Some(config) = renderer.r#virtual.as_deref() {
            self.mark_virtual_table_ancestor(config);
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
}

impl UpdateStep {
    fn lines(lines: Vec<String>, dependencies: ReactiveDependencies) -> Self {
        Self {
            lines,
            dependencies,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TemplateHole {
    field: String,
    path: Vec<usize>,
    is_text: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct TemplatePlan {
    html: String,
    holes: Vec<TemplateHole>,
}

struct CodeGenerator<'a> {
    module: &'a ComponentModule,
    metadata: Option<&'a AstMetadata>,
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
    list_record_fields: Vec<String>,
    list_order_fields: Vec<String>,
    /// Component bindings a list's row listeners read, captured by the list update.
    list_binding_fields: Vec<String>,
    /// Rows of an item-keyed list whose key an earlier row of the same update
    /// already used, released by the next update (#236).
    list_duplicate_fields: Vec<String>,
    /// Node fields that name another generated node (a list rendering into its parent).
    node_aliases: Vec<(String, String)>,
    /// Module-level helpers emitted before the class (list row prototypes).
    module_prelude_lines: Vec<String>,
    /// Generated private methods (list row record factories).
    list_methods: Vec<Vec<String>>,
    spread_fields: Vec<String>,
    style_cache_fields: Vec<String>,
    style_value_fields: Vec<String>,
    text_fields: Vec<String>,
    static_text_fields: Vec<(String, String)>,
    /// Text fields hydrated as the only child of a text-only element
    /// (`<textarea>`, `<style>`, ...), with that element's node field.
    parent_text_fields: Vec<(String, String)>,
    mount_lines: Vec<String>,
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
    uses_set_attr: bool,
    /// Whether a bound namespaced attribute writes through `setAttrNS()`.
    uses_set_attr_ns: bool,
    uses_set_child_attr: bool,
    uses_set_child_prop: bool,
    /// Whether a child expression renders through `childText()` (#320).
    uses_child_text: bool,
    uses_list_reconciliation: bool,
    uses_duplicate_key_warning: bool,
    uses_list_event_listeners: bool,
    uses_static_listen: bool,
    uses_row_refs: bool,
    virtual_lists: Vec<VirtualListSpec>,
    element_ancestors: Vec<ElementAncestor>,
    virtual_thead_row_index: Option<u32>,
    dependency_cache: DependencyCache,
    /// Node and text fields read after `#mount()`, recorded directly during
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
            list_order_fields: Vec::new(),
            list_binding_fields: Vec::new(),
            list_duplicate_fields: Vec::new(),
            node_aliases: Vec::new(),
            module_prelude_lines: Vec::new(),
            list_methods: Vec::new(),
            spread_fields: Vec::new(),
            style_cache_fields: Vec::new(),
            style_value_fields: Vec::new(),
            text_fields: Vec::new(),
            static_text_fields: Vec::new(),
            parent_text_fields: Vec::new(),
            mount_lines: Vec::new(),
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
            uses_set_attr: false,
            uses_set_attr_ns: false,
            uses_set_child_attr: false,
            uses_set_child_prop: false,
            uses_child_text: false,
            uses_list_reconciliation: false,
            uses_duplicate_key_warning: false,
            uses_list_event_listeners: false,
            uses_static_listen: false,
            uses_row_refs: false,
            virtual_lists: Vec::new(),
            element_ancestors: Vec::new(),
            virtual_thead_row_index: None,
            dependency_cache,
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

    fn mark_field_read(&mut self, field: &str) {
        self.read_fields.insert(field.to_owned());
    }

    fn generate(&mut self, root: &TemplateElement) -> CompilerResult<String> {
        self.collect_element_refs(root)?;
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
            self.mount_lines.push(format!(
                "this.#root.append((__naosStatic{template_index} ??= __naosCreateTemplate`{}`).content.cloneNode(true));",
                escape_js_template_literal(&self.static_templates[template_index])
            ));
        } else {
            let root_variable = self.emit_element(root)?;
            self.mount_lines
                .push(format!("this.#root.append({root_variable});"));
        }
        self.push_inspect_steps();

        self.elided_fields = self.unread_node_fields();
        self.emit_module()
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

    /// Node and text fields read after mount. The prerender marks exactly
    /// these, and `#hydrate()` looks up only these.
    fn hydrated_fields(&self) -> impl Iterator<Item = &String> {
        self.node_fields
            .iter()
            .chain(&self.text_fields)
            .filter(|field| !self.elided_fields.contains(field.as_str()))
    }

    fn is_elided(&self, field: &str) -> bool {
        self.elided_fields.contains(field)
    }

    fn emit_module(&self) -> CompilerResult<String> {
        let mut code = String::new();
        self.emit_runtime_imports(&mut code)?;
        self.emit_style_imports(&mut code)?;
        self.emit_component_imports(&mut code)?;
        self.emit_module_statements(&mut code)?;
        self.emit_component_style_sheet(&mut code)?;
        self.emit_template_factory(&mut code)?;
        self.emit_kernel_spec(&mut code)?;
        self.emit_module_prelude(&mut code)?;
        writeln!(
            code,
            "class {} extends (globalThis.HTMLElement ?? class {{}}) {{",
            self.module.class_name
        )
        .map_err(format_error)?;
        self.emit_form_associated_flag(&mut code)?;
        self.emit_observed_attributes(&mut code)?;
        self.emit_fields(&mut code)?;
        self.emit_constructor(&mut code)?;
        self.emit_lifecycle(&mut code)?;
        self.emit_prop_accessors(&mut code)?;
        self.emit_state_initializer(&mut code)?;
        self.emit_form_callbacks(&mut code)?;
        self.emit_mount(&mut code)?;
        self.emit_hydration(&mut code)?;
        self.emit_form_enhancements(&mut code)?;
        self.emit_bindings(&mut code)?;
        self.emit_effects(&mut code)?;
        self.emit_update(&mut code)?;
        self.emit_list_methods(&mut code)?;
        writeln!(code, "}}").map_err(format_error)?;
        if !self.module.props.is_empty() {
            writeln!(
                code,
                "__naosDefineProps({}, __naosComponentSpec);",
                self.module.class_name
            )
            .map_err(format_error)?;
        }
        self.emit_exports(&mut code)?;
        Ok(code)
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
        let mut sources = Vec::new();
        for component_import in &self.module.component_imports {
            if sources
                .iter()
                .any(|source| source == &component_import.source)
            {
                continue;
            }
            sources.push(component_import.source.clone());
            writeln!(
                code,
                "import \"{}\";",
                escape_js_string(&component_import.source)
            )
            .map_err(format_error)?;
        }
        if !sources.is_empty() {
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
        // Attribute emission can add mount lines for static values that follow
        // a spread. Keep those lines aside while serializing so every template
        // hole has been assigned before a generated field is dereferenced.
        let mount_lines_before_template = std::mem::take(&mut self.mount_lines);
        let mut plan = TemplatePlan::default();
        self.serialize_template_element(root, vec![0], &mut plan)?;
        let template_attribute_mount_lines = std::mem::take(&mut self.mount_lines);
        self.mount_lines = mount_lines_before_template;

        self.mount_lines
            .push("const fragment = __naosGetTemplate().content.cloneNode(true);".to_owned());
        if !plan.holes.is_empty() {
            let paths = plan
                .holes
                .iter()
                .map(|hole| {
                    let path = hole
                        .path
                        .iter()
                        .map(usize::to_string)
                        .collect::<Vec<_>>()
                        .join(", ");
                    format!("[{path}]")
                })
                .collect::<Vec<_>>()
                .join(", ");
            let text_hole_indexes = plan
                .holes
                .iter()
                .enumerate()
                .filter_map(|(index, hole)| hole.is_text.then_some(index.to_string()))
                .collect::<Vec<_>>()
                .join(", ");
            self.mount_lines.push(format!(
                "const holes = __naosResolveTemplateHoles(fragment, [{paths}], [{text_hole_indexes}]);"
            ));
            for (index, hole) in plan.holes.iter().enumerate() {
                self.mount_lines
                    .push(format!("this.#{} = holes[{index}];", hole.field));
            }
        }
        self.mount_lines.extend(template_attribute_mount_lines);
        self.mount_lines
            .push("this.#root.append(fragment);".to_owned());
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
        let static_role = static_string_attribute(element, "role");
        let has_aria_rowcount = element_has_named_attribute(element, "aria-rowcount");
        let contains_virtual = element_contains_virtual_list(element);
        let sole_list = sole_list_child(element);
        let needs_virtual_rowcount_hole =
            is_table_or_grid_container(&lower_tag, static_role.as_deref())
                && !has_aria_rowcount
                && contains_virtual;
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
                is_text: false,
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
        let header_rows = if is_table_or_grid_container(&lower_tag, static_role.as_deref()) {
            count_static_table_header_rows(element)
        } else {
            None
        };
        self.element_ancestors.push(ElementAncestor {
            tag_name: lower_tag,
            field: field.clone(),
            static_role,
            has_aria_rowcount,
            header_rows,
            contains_virtual_list: contains_virtual,
        });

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
        plan.holes.push(TemplateHole {
            field,
            path,
            is_text: false,
        });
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
                let text = self.child_text(trimmed);
                self.serialize_template_dynamic_text(
                    path,
                    plan,
                    text,
                    self.dependencies_for_expression(trimmed),
                );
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
            is_text: true,
        });
        self.mark_field_read(&field);
        self.push_update_line(format!("this.#{field}.data = {expression};"), dependencies);
    }

    fn push_inspect_steps(&mut self) {
        // inspect(...) lowers to dev-only console tracing gated on
        // #isDevelopment(), sharing the dependency-gated update path so a log
        // fires on mount and whenever one of the traced sources changes.
        let inspects = self.module.inspects.clone();
        for inspect in inspects {
            let dependencies = self.dependencies_for_expression(&inspect.arguments);
            self.push_update_line(
                format!(
                    "if (this.#isDevelopment()) console.debug(\"[naos] <\" + this.localName + \"> inspect({})\", {});",
                    escape_js_string(&inspect.arguments),
                    inspect.arguments
                ),
                dependencies,
            );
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
        let dependencies = self
            .branch_guards
            .iter()
            .fold(dependencies, |merged, (_, guard_dependencies)| {
                merge_dependencies(merged, guard_dependencies)
            });
        UpdateStep::lines(wrapped, dependencies)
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

    fn binding_names(&self) -> Vec<String> {
        binding_names_with_refs(self.module, &self.element_ref_names)
    }

    fn collect_element_refs(&mut self, element: &TemplateElement) -> CompilerResult<()> {
        for attribute in &element.attributes {
            let TemplateAttribute::Named { name, value } = attribute else {
                continue;
            };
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
                TemplateChild::List(_) => {}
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
                    .map(|binding| self.dependencies_for_expression(&binding.expression)),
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

    fn has_observed_attributes(&self) -> bool {
        self.form_model().is_some()
            || self
                .module
                .props
                .iter()
                .any(|prop| prop.kind != PropKind::Rich)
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
            && !self.uses_row_refs
            && self.virtual_lists.is_empty()
            && !template_handlers_may_use_signal(&self.module.template, self.metadata)
    }

    fn uses_keyed_selectors(&self) -> bool {
        !self.module.keyed_selectors.is_empty()
    }

    fn emit_runtime_imports(&self, code: &mut String) -> CompilerResult<()> {
        let mut kernel_helpers = vec![
            "K as __naosKernel",
            "connect as __naosConnect",
            "createKernel as __naosCreateKernel",
            "disconnect as __naosDisconnect",
        ];
        if self.module.options.define {
            kernel_helpers.push("defineComponent as __naosDefineComponent");
        }
        if self.has_observed_attributes() {
            kernel_helpers.push("attrChanged as __naosAttrChanged");
        }
        if !self.module.props.is_empty() {
            kernel_helpers.push("defineProps as __naosDefineProps");
        }
        if self.module.connected_callbacks.len() > 1 || self.module.disconnected_callbacks.len() > 1
        {
            kernel_helpers.push("runCallback as __naosRunCallback");
        }
        if !self.module.states.is_empty() {
            kernel_helpers.push("stateAccessor as __naosStateAccessor");
        }
        if !self.module.computed.is_empty() {
            kernel_helpers.push("computedAccessor as __naosComputedAccessor");
        }
        if !self.module.events.is_empty() {
            kernel_helpers.push("emitter as __naosEmitter");
        }
        if self.module.uses_host_helpers {
            kernel_helpers.push("hostApi as __naosHostApi");
        }
        if self.module.clx_local.is_some() {
            kernel_helpers.push("clx as __naosClx");
        }
        if !self.module.form_controls.is_empty() {
            kernel_helpers.push("shouldUpdate as __naosShouldUpdate");
        }
        if !self.module.effects.is_empty() {
            kernel_helpers.push("runEffect as __naosRunEffect");
        }
        if self.uses_event_listeners() {
            kernel_helpers.push("listen as __naosListen");
        }
        if self.uses_row_refs {
            kernel_helpers.push("createRowRef as __naosCreateRowRef");
        }
        if self.uses_list_reconciliation {
            kernel_helpers.push("reconcileKeyedNodes as __naosReconcileKeyedNodes");
            kernel_helpers.push("inertDocument as __naosInertDocument");
        }
        if self.uses_duplicate_key_warning {
            kernel_helpers.push("warnDuplicateKey as __naosWarnDuplicateKey");
        }
        if self.uses_keyed_selectors() {
            kernel_helpers.push("registerKeyedBinding as __naosRegisterKeyedBinding");
            kernel_helpers.push("unregisterKeyedBinding as __naosUnregisterKeyedBinding");
        }
        if self.uses_set_attr {
            kernel_helpers.push("setAttr as __naosSetAttr");
        }
        if self.uses_set_attr_ns {
            kernel_helpers.push("setAttrNS as __naosSetAttrNS");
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
        if self.uses_hydration_markers() {
            kernel_helpers.push("hydrationMarkers as __naosHydrationMarkers");
        }
        if self.uses_hydration_element() {
            kernel_helpers.push("hydrationElement as __naosHydrationElement");
        }
        if self.uses_hydration_text() {
            kernel_helpers.push("hydrationText as __naosHydrationText");
        }
        if self.uses_hydration_child_text() {
            kernel_helpers.push("hydrationChildText as __naosHydrationChildText");
        }
        if self.template_plan.is_some() || !self.static_templates.is_empty() {
            kernel_helpers.push("createTemplate as __naosCreateTemplate");
        }
        if self
            .template_plan
            .as_ref()
            .is_some_and(|plan| !plan.holes.is_empty())
        {
            kernel_helpers.push("resolveTemplateHoles as __naosResolveTemplateHoles");
        }
        if !self.module.form_controls.is_empty() {
            kernel_helpers.push("flushSync as __naosFlushSync");
            kernel_helpers.push("markAllDirty as __naosMarkAllDirty");
            if self.form_model().is_some() {
                // A parent's `value` write batches like a prop write (#238).
                kernel_helpers.push("flushPropChange as __naosFlushPropChange");
            }
        }
        if !self.module.options.styles.is_empty() {
            kernel_helpers.push("lazySheet as __naosLazySheet");
        }
        if !self.virtual_lists.is_empty() {
            kernel_helpers.push("lifecycleSignal as __naosLifecycleSignal");
            kernel_helpers.push("markStructuralDirty as __naosMarkStructuralDirty");
            kernel_helpers.push("scheduleFlush as __naosScheduleFlush");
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
                spec.config.scaled.is_none()
                    && matches!(
                        spec.config.scroller,
                        TemplateListVirtualScroller::Parent
                            | TemplateListVirtualScroller::SelfContainer
                    )
            });
            let uses_scaled_container = self.virtual_lists.iter().any(|spec| {
                spec.config.scaled.is_some()
                    && matches!(
                        spec.config.scroller,
                        TemplateListVirtualScroller::Parent
                            | TemplateListVirtualScroller::SelfContainer
                    )
            });
            let uses_window = self
                .virtual_lists
                .iter()
                .any(|spec| spec.config.scroller == TemplateListVirtualScroller::Window);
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
            virtual_imports.push("syncSpacer as __naosVirtualSyncSpacer");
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
        writeln!(code, "const __naosComponentSpec = {{").map_err(format_error)?;
        writeln!(code, "  shadow: {},", self.module.options.shadow).map_err(format_error)?;
        if !self.module.uses_host_helpers {
            // Without `host()` nothing can read the instance id, so connecting
            // skips the root-local order lookup.
            writeln!(code, "  hostId: false,").map_err(format_error)?;
        }
        writeln!(code, "  defaults: {{").map_err(format_error)?;
        for prop in &self.module.props {
            writeln!(
                code,
                "    {}: {},",
                prop.local_name,
                default_value_for_prop(prop)
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }},").map_err(format_error)?;
        writeln!(code, "  props: {{").map_err(format_error)?;
        for prop in &self.module.props {
            let reflect = prop.kind != PropKind::Rich;
            writeln!(
                code,
                "    {}: {{ source: \"{}\", attribute: \"{}\", coerce: (value) => {}, reflect: {} }},",
                prop.prop_name,
                prop.local_name,
                prop.attribute_name,
                setter_parse_expression(prop),
                reflect
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }},").map_err(format_error)?;
        writeln!(code, "  attrs: {{").map_err(format_error)?;
        for prop in &self.module.props {
            if prop.kind == PropKind::Rich {
                continue;
            }
            writeln!(
                code,
                "    \"{}\": {{ prop: \"{}\", parse: (value) => {} }},",
                prop.attribute_name,
                prop.local_name,
                attr_parse_expression(prop).replace("newValue", "value")
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }},").map_err(format_error)?;
        let mut keyed_selectors_by_source = BTreeMap::<&str, Vec<&str>>::new();
        for selector in &self.module.keyed_selectors {
            keyed_selectors_by_source
                .entry(&selector.source_name)
                .or_default()
                .push(&selector.local_name);
        }
        if !keyed_selectors_by_source.is_empty() {
            writeln!(code, "  keyedSelectors: {{").map_err(format_error)?;
            for (source, selectors) in keyed_selectors_by_source {
                let selectors = selectors
                    .into_iter()
                    .map(|selector| format!("\"{}\"", escape_js_string(selector)))
                    .collect::<Vec<_>>()
                    .join(", ");
                writeln!(code, "    \"{}\": [{selectors}],", escape_js_string(source))
                    .map_err(format_error)?;
            }
            writeln!(code, "  }},").map_err(format_error)?;
        }
        if !self.module.options.styles.is_empty() {
            writeln!(code, "  styles: __naosComponentStyles,").map_err(format_error)?;
        }
        writeln!(code, "}};").map_err(format_error)?;
        writeln!(code).map_err(format_error)?;
        Ok(())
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

    fn emit_observed_attributes(&self, code: &mut String) -> CompilerResult<()> {
        if !self.has_observed_attributes() {
            return Ok(());
        }
        let attributes = self
            .module
            .props
            .iter()
            .filter(|prop| prop.kind != PropKind::Rich)
            .map(|prop| format!("\"{}\"", prop.attribute_name))
            .chain(
                self.form_model()
                    .map(|model| format!("\"{}\"", model.properties().0)),
            )
            .collect::<Vec<_>>()
            .join(", ");
        writeln!(code, "  static get observedAttributes() {{").map_err(format_error)?;
        writeln!(code, "    return [{attributes}];").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_form_associated_flag(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.form_controls.is_empty() {
            return Ok(());
        }
        writeln!(code, "  static formAssociated = true;").map_err(format_error)?;
        Ok(())
    }

    fn emit_fields(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "  #root;").map_err(format_error)?;
        // DOM nodes, refs, and keyed-list records are component-specific.
        // Scheduling, dirty tracking, host scopes, and lifecycle state live
        // in the shared runtime kernel.
        if self.has_binding_accessors() {
            writeln!(code, "  #bindingAccessors;").map_err(format_error)?;
        }
        if !self.element_ref_names.is_empty() {
            writeln!(code, "  #refs = {{}};").map_err(format_error)?;
        }
        if self.form_model().is_some() {
            writeln!(code, "  #currentValue;").map_err(format_error)?;
        }
        if !self.module.form_controls.is_empty() {
            writeln!(code, "  #customError = \"\";").map_err(format_error)?;
            writeln!(code, "  #internals;").map_err(format_error)?;
            writeln!(code, "  #formDisabled = false;").map_err(format_error)?;
        }
        if !self.module.props.is_empty() {
            writeln!(code, "  #props = {{").map_err(format_error)?;
            for prop in &self.module.props {
                writeln!(
                    code,
                    "    {}: {},",
                    prop.local_name,
                    default_value_for_prop(prop)
                )
                .map_err(format_error)?;
            }
            writeln!(code, "  }};").map_err(format_error)?;
        }
        if !self.module.states.is_empty() {
            writeln!(code, "  #state = {{}};").map_err(format_error)?;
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
        for field in &self.list_order_fields {
            writeln!(code, "  #{field} = [];").map_err(format_error)?;
        }
        for field in self
            .list_binding_fields
            .iter()
            .chain(&self.list_duplicate_fields)
        {
            writeln!(code, "  #{field};").map_err(format_error)?;
        }
        for spec in &self.virtual_lists {
            let field = &spec.field;
            writeln!(code, "  #{field}Virtual;").map_err(format_error)?;
            writeln!(code, "  #{field}Spacers = [];").map_err(format_error)?;
            writeln!(code, "  #{field}SpacerCount = 0;").map_err(format_error)?;
            writeln!(code, "  #{field}Count = 0;").map_err(format_error)?;
            writeln!(code, "  #{field}Persisted = new Set();").map_err(format_error)?;
            writeln!(code, "  #{field}PersistedSource;").map_err(format_error)?;
            writeln!(code, "  #{field}PersistedAt = [];").map_err(format_error)?;
            writeln!(code, "  #{field}ShiftNext = false;").map_err(format_error)?;
            writeln!(code, "  #{field}FocusCleanup;").map_err(format_error)?;
            writeln!(code, "  #{field}FocusPinnedNode;").map_err(format_error)?;
            if spec.config.on_range_change.is_some() {
                writeln!(code, "  #{field}RangeStart = -1;").map_err(format_error)?;
                writeln!(code, "  #{field}RangeEnd = -1;").map_err(format_error)?;
                writeln!(code, "  #{field}RangeCount = -1;").map_err(format_error)?;
            }
        }
        for field in &self.spread_fields {
            writeln!(
                code,
                "  #{field} = {{ names: new Set(), listeners: new Map(), styles: new Set(), raw: false }};"
            )
            .map_err(format_error)?;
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

    /// One kernel spec per class: the lifecycle callbacks reach the instance
    /// through `kernel.element`, so constructing an element allocates no spec
    /// copy and no per-instance callback closures.
    fn emit_static_kernel_spec(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "  static #kernelSpec = {{").map_err(format_error)?;
        writeln!(code, "    ...__naosComponentSpec,").map_err(format_error)?;
        let mut callbacks = Vec::new();
        if !self.module.states.is_empty() {
            callbacks.push(("initState", "(kernel)", "#initializeState()"));
        }
        callbacks.push(("mount", "(kernel)", "#mount()"));
        callbacks.push(("hydrate", "(kernel)", "#hydrate()"));
        if !self.form_enhancement_lines.is_empty() {
            callbacks.push(("initFormActions", "(kernel)", "#initializeFormActions()"));
        }
        if !self.update_steps.is_empty() {
            callbacks.push(("update", "(kernel, dirtySources)", "#update(dirtySources)"));
        }
        if !self.module.effects.is_empty() {
            callbacks.push((
                "effects",
                "(kernel, dirtySources)",
                "#runEffects(dirtySources)",
            ));
        }
        if !self.module.form_controls.is_empty() {
            callbacks.push((
                "syncFormValue",
                "(kernel, dirtySources)",
                "#syncFormValue(dirtySources)",
            ));
        }
        if !self.module.connected_callbacks.is_empty() || !self.virtual_lists.is_empty() {
            callbacks.push(("connected", "(kernel)", "#runConnectedCallbacks()"));
        }
        if !self.module.disconnected_callbacks.is_empty() {
            callbacks.push(("disconnected", "(kernel)", "#runDisconnectedCallbacks()"));
        }
        for (name, parameters, call) in callbacks {
            writeln!(code, "    {name}: {parameters} => kernel.element.{call},")
                .map_err(format_error)?;
        }
        writeln!(code, "  }};").map_err(format_error)?;
        Ok(())
    }

    fn emit_constructor(&self, code: &mut String) -> CompilerResult<()> {
        self.emit_static_kernel_spec(code)?;
        writeln!(code, "  constructor() {{").map_err(format_error)?;
        writeln!(code, "    super();").map_err(format_error)?;
        if !self.module.form_controls.is_empty() {
            writeln!(code, "    this.#internals = this.attachInternals();")
                .map_err(format_error)?;
            let model_handle = if self.form_model().is_some() {
                ", isValueDirty: () => this.#currentValue !== undefined"
            } else {
                ""
            };
            writeln!(code, "    this[Symbol.for(\"naos.formControl\")] = {{ formAssociated: true, internals: this.#internals, sync: () => this.#syncFormValue(null){model_handle} }};").map_err(format_error)?;
            if let Some(model) = self.form_model() {
                let (live, default) = model.properties();
                let boolean = model == crate::model::FormValueModel::Checked;
                let reflect = if boolean {
                    "toggleAttribute"
                } else {
                    "setAttribute"
                };
                let coerce = if boolean {
                    "Boolean(value)"
                } else {
                    "String(value ?? \"\")"
                };
                writeln!(code, "    if (Object.hasOwn(this, '{default}')) {{ const value = this.{default}; delete this.{default}; this.{reflect}('{live}', {}); }}", if boolean { "Boolean(value)" } else { "String(value)" }).map_err(format_error)?;
                writeln!(code, "    if (Object.hasOwn(this, '{live}')) {{ const value = this.{live}; delete this.{live}; this.#currentValue = {coerce}; }}").map_err(format_error)?;
            }
        }
        if self.module.options.delegates_focus {
            writeln!(
                code,
                "    const hasDeclarativeRoot = Boolean(this.shadowRoot);"
            )
            .map_err(format_error)?;
            writeln!(code, "    if (!hasDeclarativeRoot) this.attachShadow({{ mode: \"open\", delegatesFocus: true }});").map_err(format_error)?;
        }
        // The kernel shares the element's own prop and state records.
        let mut arguments = vec![
            "this".to_owned(),
            format!("{}.#kernelSpec", self.module.class_name),
        ];
        let optional_arguments = [
            (!self.module.props.is_empty()).then_some("this.#props"),
            (!self.module.states.is_empty()).then_some("this.#state"),
            self.module
                .options
                .delegates_focus
                .then_some("hasDeclarativeRoot"),
        ];
        let used_arguments = optional_arguments
            .iter()
            .rposition(Option::is_some)
            .map_or(0, |index| index + 1);
        arguments.extend(
            optional_arguments[..used_arguments]
                .iter()
                .map(|argument| argument.unwrap_or("undefined").to_owned()),
        );
        writeln!(
            code,
            "    const kernel = __naosCreateKernel({});",
            arguments.join(", ")
        )
        .map_err(format_error)?;
        writeln!(code, "    this.#root = kernel.root;").map_err(format_error)?;
        writeln!(code, "    this[__naosKernel] = kernel;").map_err(format_error)?;
        if let Some(first_virtual) = self.virtual_lists.first() {
            let field = &first_virtual.field;
            writeln!(
                code,
                "    this[Symbol.for(\"naos.virtual\")] = {{ persist: (key) => {{ this.#{field}Persisted.add(key); this.#{field}PersistedSource = undefined; __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }}, unpersist: (key) => {{ if (this.#{field}Persisted.delete(key)) {{ this.#{field}PersistedSource = undefined; __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }} }}, scrollToIndex: (index, options) => this.#{field}Virtual?.scrollToIndex(index, options), shiftNext: () => {{ this.#{field}ShiftNext = true; }}, measure: () => this.#{field}Virtual?.measure(), range: () => ({{ start: this.#{field}Virtual?.start ?? 0, end: this.#{field}Virtual?.end ?? 0, count: this.#{field}Count }}) }};"
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_lifecycle(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "  connectedCallback() {{").map_err(format_error)?;
        writeln!(code, "    __naosConnect(this[__naosKernel]);").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        writeln!(code, "  disconnectedCallback() {{").map_err(format_error)?;
        writeln!(code, "    __naosDisconnect(this[__naosKernel]);").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        if self.moves_without_lifecycle() {
            // `moveBefore()` (keyed list reorders) keeps this element connected;
            // nothing it renders depends on a disconnect/connect pair.
            writeln!(code, "  connectedMoveCallback() {{}}").map_err(format_error)?;
        }
        if self.has_observed_attributes() {
            writeln!(
                code,
                "  attributeChangedCallback(name, oldValue, newValue) {{"
            )
            .map_err(format_error)?;
            if let Some(model) = self.form_model() {
                let live = model.properties().0;
                writeln!(code, "    if (name === '{live}') {{ if (oldValue !== newValue && this.#currentValue === undefined) this.#syncModel(); return; }}").map_err(format_error)?;
            }
            writeln!(
                code,
                "    __naosAttrChanged(this[__naosKernel], name, oldValue, newValue);"
            )
            .map_err(format_error)?;
            writeln!(code, "  }}").map_err(format_error)?;
        }
        self.emit_connected_method(code)?;
        self.emit_lifecycle_callback_method(
            code,
            "#runDisconnectedCallbacks",
            &self.module.disconnected_callbacks,
        )?;
        Ok(())
    }

    fn emit_connected_method(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.connected_callbacks.is_empty() && self.virtual_lists.is_empty() {
            return Ok(());
        }
        writeln!(code, "  #runConnectedCallbacks() {{").map_err(format_error)?;
        for spec in &self.virtual_lists {
            let field = &spec.field;
            let layout_expr = match &spec.config.layout {
                TemplateListVirtualLayout::Fixed(size) => {
                    format!("__naosVirtualFixedLayout({size})")
                }
                TemplateListVirtualLayout::Measured(estimate) => {
                    format!("__naosVirtualMeasuredLayout({estimate})")
                }
            };
            let overscan_part = spec
                .config
                .overscan
                .map_or_else(String::new, |overscan| format!(" overscan: {overscan},"));
            let anchor_part = match spec.config.anchor {
                TemplateListVirtualAnchor::Start => "",
                TemplateListVirtualAnchor::End => " anchor: \"end\",",
            };
            let driver_fn = if spec.config.scaled.is_some() {
                "__naosVirtualScaledContainerDriver"
            } else {
                "__naosVirtualContainerDriver"
            };
            let max_size_part = match &spec.config.scaled {
                Some(TemplateListVirtualScaled::MaxSize(max)) => {
                    format!(" maxScrollSize: {max},")
                }
                _ => String::new(),
            };
            writeln!(code, "    this.#{field}Virtual?.destroy();").map_err(format_error)?;
            match spec.config.scroller {
                TemplateListVirtualScroller::Window => {
                    writeln!(
                        code,
                        "    this.#{field}Virtual = __naosVirtualWindowDriver(this.#{field}, {{ layout: {layout_expr},{overscan_part}{anchor_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
                TemplateListVirtualScroller::Parent => {
                    writeln!(
                        code,
                        "    this.#{field}Virtual = {driver_fn}(this.#{field}, {{ layout: {layout_expr}, scroller: \"parent\",{overscan_part}{anchor_part}{max_size_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
                TemplateListVirtualScroller::SelfContainer => {
                    writeln!(
                        code,
                        "    this.#{field}Virtual = {driver_fn}(this.#{field}, {{ layout: {layout_expr}, scroller: \"self\",{overscan_part}{anchor_part}{max_size_part} signal: __naosLifecycleSignal(this[__naosKernel]), onRange: () => {{ __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }} }});"
                    )
                    .map_err(format_error)?;
                }
            }
        }
        self.emit_lifecycle_callback_lines(code, &self.module.connected_callbacks)?;
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_lifecycle_callback_method(
        &self,
        code: &mut String,
        name: &str,
        callbacks: &[crate::model::LifecycleCallbackDefinition],
    ) -> CompilerResult<()> {
        if callbacks.is_empty() {
            return Ok(());
        }
        writeln!(code, "  {name}() {{").map_err(format_error)?;
        self.emit_lifecycle_callback_lines(code, callbacks)?;
        writeln!(code, "  }}").map_err(format_error)?;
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
        let names = self.binding_names().join(", ");
        if !names.is_empty() {
            writeln!(code, "    const {{ {names} }} = this.#createBindings();")
                .map_err(format_error)?;
        }
        // Each callback runs as its own authored function, so a `return`, an
        // expression body, or a local declaration stays scoped to it. The
        // source is copied verbatim to keep template literal contents intact.
        // The runtime reports a throwing lifecycle method; with several
        // callbacks each one is isolated so a throw cannot skip the others.
        let isolate = callbacks.len() > 1;
        for callback in callbacks {
            if isolate {
                writeln!(
                    code,
                    "    __naosRunCallback(this[__naosKernel], () => ({})());",
                    callback.callback
                )
                .map_err(format_error)?;
            } else {
                writeln!(code, "    ({})();", callback.callback).map_err(format_error)?;
            }
        }
        Ok(())
    }

    fn emit_prop_accessors(&self, code: &mut String) -> CompilerResult<()> {
        let _ = code;
        Ok(())
    }

    fn emit_state_initializer(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.states.is_empty() {
            return Ok(());
        }
        writeln!(code, "  #initializeState() {{").map_err(format_error)?;
        for prop in &self.module.props {
            writeln!(
                code,
                "    const {} = this.#props.{};",
                prop.local_name, prop.local_name
            )
            .map_err(format_error)?;
        }
        for state in &self.module.states {
            writeln!(
                code,
                "    this.#state.{} = {};",
                state.local_name, state.initial_value
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_form_callbacks(&self, code: &mut String) -> CompilerResult<()> {
        let Some(form_control) = self.module.form_controls.first() else {
            return Ok(());
        };

        if let Some(model) = form_control.model {
            let (live, default) = model.properties();
            let (read, write, coerce) = match model {
                crate::model::FormValueModel::Value => (
                    "this.getAttribute('value') ?? ''",
                    "this.setAttribute('value', String(value))",
                    "String(value ?? '')",
                ),
                crate::model::FormValueModel::Checked => (
                    "this.hasAttribute('checked')",
                    "this.toggleAttribute('checked', Boolean(value))",
                    "Boolean(value)",
                ),
            };
            writeln!(code, "  get {default}() {{ return {read}; }}").map_err(format_error)?;
            writeln!(code, "  set {default}(value) {{ {write}; }}").map_err(format_error)?;
            writeln!(
                code,
                "  get {live}() {{ return this.#currentValue ?? this.{default}; }}"
            )
            .map_err(format_error)?;
            writeln!(
                code,
                "  set {live}(value) {{ const next = {coerce}; if (next === this.#currentValue) return; this.#currentValue = next; this.#syncModel(); }}"
            )
            .map_err(format_error)?;
            writeln!(code, "  #syncModel() {{").map_err(format_error)?;
            writeln!(code, "    const kernel = this[__naosKernel];").map_err(format_error)?;
            writeln!(code, "    __naosMarkAllDirty(kernel);").map_err(format_error)?;
            writeln!(
                code,
                "    if (kernel.mounted) __naosFlushPropChange(kernel); else this.#syncFormValue(null);"
            )
            .map_err(format_error)?;
            writeln!(code, "  }}").map_err(format_error)?;
        }
        for name in [
            "form",
            "labels",
            "validity",
            "validationMessage",
            "willValidate",
        ] {
            writeln!(code, "  get {name}() {{ return this.#internals.{name}; }}")
                .map_err(format_error)?;
        }
        for name in ["checkValidity", "reportValidity"] {
            writeln!(code, "  {name}() {{ return this.#internals.{name}(); }}")
                .map_err(format_error)?;
        }
        writeln!(code, "  setCustomValidity(message) {{").map_err(format_error)?;
        writeln!(code, "    const next = String(message);").map_err(format_error)?;
        writeln!(
            code,
            "    if (!next && this.#customError) this.#internals.setValidity({{}});"
        )
        .map_err(format_error)?;
        writeln!(code, "    this.#customError = next;").map_err(format_error)?;
        writeln!(code, "    this.#validateForm();").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        self.emit_sync_form_value(code, form_control)?;
        self.emit_form_reset_callback(code, form_control)?;
        self.emit_form_disabled_callback(code, form_control)?;
        Ok(())
    }

    fn emit_sync_form_value(
        &self,
        code: &mut String,
        form_control: &FormControlDefinition,
    ) -> CompilerResult<()> {
        let arguments = match &form_control.state_expression {
            Some(state) => format!("{}, {state}", form_control.value_expression),
            None => form_control.value_expression.clone(),
        };
        writeln!(code, "  #syncFormValue(dirtySources) {{").map_err(format_error)?;
        self.emit_binding_declarations(code)?;
        let mut value_dependencies =
            self.dependencies_for_expression(&form_control.value_expression);
        if let Some(state) = &form_control.state_expression {
            value_dependencies =
                merge_dependencies(value_dependencies, &self.dependencies_for_expression(state));
        }
        let value_deps = dependencies_argument(&value_dependencies);
        writeln!(
            code,
            "    if (__naosShouldUpdate({value_deps}, dirtySources)) {{"
        )
        .map_err(format_error)?;
        writeln!(code, "      this.#internals.setFormValue({arguments});").map_err(format_error)?;
        writeln!(code, "    }}").map_err(format_error)?;
        writeln!(code, "    this.#validateForm();").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        writeln!(code, "  #validateForm() {{").map_err(format_error)?;
        if form_control.validate_callback.is_some()
            || form_control.after_validate_callback.is_some()
        {
            self.emit_binding_declarations(code)?;
        }
        if let Some(validate) = &form_control.validate_callback {
            writeln!(
                code,
                "    const __naosAnchor = ({validate})(this.#internals);"
            )
            .map_err(format_error)?;
            writeln!(code, "    if (this.#customError) this.#internals.setValidity({{ customError: true }}, this.#customError, __naosAnchor?.nodeType === 1 ? __naosAnchor : undefined);").map_err(format_error)?;
        } else {
            writeln!(code, "    if (this.#customError) this.#internals.setValidity({{ customError: true }}, this.#customError);").map_err(format_error)?;
        }
        if let Some(after_validate) = &form_control.after_validate_callback {
            writeln!(code, "    ({after_validate})(this.#internals);").map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_binding_declarations(&self, code: &mut String) -> CompilerResult<()> {
        let names = self.binding_names().join(", ");
        if !names.is_empty() {
            writeln!(code, "    const {{ {names} }} = this.#createBindings();")
                .map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_form_reset_callback(
        &self,
        code: &mut String,
        form_control: &FormControlDefinition,
    ) -> CompilerResult<()> {
        writeln!(code, "  formResetCallback() {{").map_err(format_error)?;
        if form_control.model.is_some() {
            writeln!(code, "    this.#currentValue = undefined;").map_err(format_error)?;
        }
        if let Some(reset) = &form_control.reset_callback {
            self.emit_binding_declarations(code)?;
            writeln!(code, "    ({reset})();").map_err(format_error)?;
        } else if !self.module.states.is_empty() {
            writeln!(code, "    this.#initializeState();").map_err(format_error)?;
        }
        writeln!(code, "    __naosMarkAllDirty(this[__naosKernel]);").map_err(format_error)?;
        writeln!(code, "    __naosFlushSync(this[__naosKernel]);").map_err(format_error)?;
        if form_control.model.is_some() {
            writeln!(
                code,
                "    if (!this[__naosKernel].mounted) this.#syncFormValue(null);"
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        if let Some(restore) = &form_control.restore_callback {
            writeln!(
                code,
                "  formStateRestoreCallback(__naosSavedState, __naosRestoreMode) {{"
            )
            .map_err(format_error)?;
            self.emit_binding_declarations(code)?;
            writeln!(
                code,
                "    ({restore})(__naosSavedState, __naosRestoreMode);"
            )
            .map_err(format_error)?;
            writeln!(code, "    __naosMarkAllDirty(this[__naosKernel]);").map_err(format_error)?;
            writeln!(code, "    __naosFlushSync(this[__naosKernel]);").map_err(format_error)?;
            writeln!(code, "  }}").map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_form_disabled_callback(
        &self,
        code: &mut String,
        form_control: &FormControlDefinition,
    ) -> CompilerResult<()> {
        writeln!(code, "  formDisabledCallback(disabled) {{").map_err(format_error)?;
        if let Some(disabled_expression) = &form_control.disabled_expression
            && self.module.props.iter().any(|prop| {
                prop.local_name == disabled_expression.trim()
                    && matches!(prop.kind, PropKind::Boolean)
            })
        {
            writeln!(code, "    this.#formDisabled = disabled;").map_err(format_error)?;
            writeln!(code, "    __naosMarkAllDirty(this[__naosKernel]);").map_err(format_error)?;
        }
        writeln!(code, "    __naosFlushSync(this[__naosKernel]);").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn emit_mount(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "  #mount() {{").map_err(format_error)?;
        for line in &self.mount_lines {
            if let Some(field) = Self::mount_field_write(line)
                && self.is_elided(field)
            {
                continue;
            }
            writeln!(code, "    {line}").map_err(format_error)?;
        }
        if !self.ref_lines.is_empty() {
            writeln!(code, "    this.#applyRefs();").map_err(format_error)?;
        }
        if !self.listener_lines.is_empty() {
            writeln!(code, "    this.#installEventListeners();").map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    /// The field a `#mount` line only writes, as in `this.#node3 = node3;`
    /// or `this.#text1 = holes[1];`: the value reads no field and calls
    /// nothing, so leaving the line out of the probe hides no read.
    fn mount_field_write(line: &str) -> Option<&str> {
        let (field, value) = line.strip_prefix("this.#")?.split_once(" = ")?;
        let value = value.strip_suffix(';')?;
        (!value.contains('#') && !value.contains('(')).then_some(field)
    }

    fn emit_hydration(&self, code: &mut String) -> CompilerResult<()> {
        writeln!(code, "  #hydrate() {{").map_err(format_error)?;
        writeln!(code, "    try {{").map_err(format_error)?;
        self.emit_hydration_lookups(code)?;
        if !self.ref_lines.is_empty() {
            writeln!(code, "      this.#applyRefs();").map_err(format_error)?;
        }
        if !self.listener_lines.is_empty() {
            writeln!(code, "      this.#installEventListeners();").map_err(format_error)?;
        }
        writeln!(code, "    }} catch (error) {{").map_err(format_error)?;
        writeln!(code, "      if (this.#isDevelopment()) {{").map_err(format_error)?;
        writeln!(code, "        throw error;").map_err(format_error)?;
        writeln!(code, "      }}").map_err(format_error)?;
        writeln!(code, "      this.#remount();").map_err(format_error)?;
        writeln!(code, "    }}").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        writeln!(code, "  #remount() {{").map_err(format_error)?;
        writeln!(code, "    this.#root.replaceChildren();").map_err(format_error)?;
        writeln!(code, "    this.#mount();").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        writeln!(code, "  #isDevelopment() {{").map_err(format_error)?;
        writeln!(code, "    return import.meta.env?.DEV ?? true;").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        if !self.listener_lines.is_empty() {
            writeln!(code, "  #installEventListeners() {{").map_err(format_error)?;
            for line in &self.listener_lines {
                writeln!(code, "    {line}").map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
        }
        if !self.ref_lines.is_empty() {
            writeln!(code, "  #applyRefs() {{").map_err(format_error)?;
            for line in &self.ref_lines {
                writeln!(code, "    {line}").map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
        }
        Ok(())
    }

    /// Resolves the hydrated fields from one marker map, built in a single
    /// pass over the shadow root (#452).
    fn emit_hydration_lookups(&self, code: &mut String) -> CompilerResult<()> {
        if self.uses_hydration_markers() {
            writeln!(
                code,
                "      const markers = __naosHydrationMarkers(this.#root);"
            )
            .map_err(format_error)?;
        }
        for field in self
            .node_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            if let Some((_, target)) = self.node_aliases.iter().find(|(alias, _)| alias == field) {
                writeln!(code, "      this.#{field} = this.#{target};").map_err(format_error)?;
                continue;
            }
            writeln!(
                code,
                "      this.#{field} = __naosHydrationElement(markers, \"{field}\");"
            )
            .map_err(format_error)?;
        }
        for field in self
            .text_fields
            .iter()
            .filter(|field| !self.is_elided(field))
        {
            if let Some((_, parent)) = self
                .parent_text_fields
                .iter()
                .find(|(text_field, _)| text_field == field)
            {
                writeln!(
                    code,
                    "      this.#{field} = __naosHydrationChildText(markers, this.#{parent});"
                )
                .map_err(format_error)?;
                continue;
            }
            writeln!(
                code,
                "      this.#{field} = __naosHydrationText(markers, \"{field}\");"
            )
            .map_err(format_error)?;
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
        Ok(())
    }

    /// Whether `#hydrate()` resolves any field: it then builds the marker map.
    fn uses_hydration_markers(&self) -> bool {
        self.hydrated_fields().next().is_some()
    }

    fn uses_hydration_element(&self) -> bool {
        self.node_fields.iter().any(|field| {
            !self.is_elided(field) && !self.node_aliases.iter().any(|(alias, _)| alias == field)
        })
    }

    fn uses_hydration_text(&self) -> bool {
        self.text_fields.iter().any(|field| {
            !self.is_elided(field)
                && !self
                    .parent_text_fields
                    .iter()
                    .any(|(text_field, _)| text_field == field)
        })
    }

    fn uses_hydration_child_text(&self) -> bool {
        self.parent_text_fields
            .iter()
            .any(|(text_field, _)| !self.is_elided(text_field))
    }

    fn emit_form_enhancements(&self, code: &mut String) -> CompilerResult<()> {
        if !self.form_enhancement_lines.is_empty() {
            writeln!(code, "  #initializeFormActions() {{").map_err(format_error)?;
            for line in &self.form_enhancement_lines {
                writeln!(code, "    {line}").map_err(format_error)?;
            }
            writeln!(code, "  }}").map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_bindings(&self, code: &mut String) -> CompilerResult<()> {
        if self.binding_names().is_empty() {
            return Ok(());
        }
        writeln!(code, "  #createBindings() {{").map_err(format_error)?;
        for prop in &self.module.props {
            let is_form_disabled = self.module.form_controls.first().is_some_and(|form| {
                form.disabled_expression
                    .as_deref()
                    .is_some_and(|expression| {
                        expression.trim() == prop.local_name
                            && matches!(prop.kind, PropKind::Boolean)
                    })
            });
            let suffix = if is_form_disabled {
                " || this.#formDisabled"
            } else {
                ""
            };
            writeln!(
                code,
                "    const {} = this.#props.{}{};",
                prop.local_name, prop.local_name, suffix
            )
            .map_err(format_error)?;
        }
        if let Some(form) = self.module.form_controls.first() {
            writeln!(
                code,
                "    const {} = this[Symbol.for(\"naos.formControl\")];",
                form.local_name
            )
            .map_err(format_error)?;
        }
        self.emit_binding_accessors(code)?;
        for computed in &self.module.computed {
            self.emit_computed_binding(code, computed)?;
        }
        for selector in &self.module.keyed_selectors {
            self.emit_keyed_selector_binding(code, selector)?;
        }
        for ref_name in &self.element_ref_names {
            writeln!(
                code,
                "    const {ref_name} = this.#refs.{ref_name} ?? null;"
            )
            .map_err(format_error)?;
        }
        if let Some(clx_local) = &self.module.clx_local {
            writeln!(code, "    const {clx_local} = __naosClx;").map_err(format_error)?;
        }
        let names = self.binding_names().join(", ");
        writeln!(code, "    return {{ {names} }};").map_err(format_error)?;
        writeln!(code, "  }}").map_err(format_error)?;
        Ok(())
    }

    fn has_binding_accessors(&self) -> bool {
        !self.module.states.is_empty()
            || !self.module.events.is_empty()
            || self.module.uses_host_helpers
    }

    /// State accessors, event emitters and the `host` handle only close over the
    /// kernel, so one set per instance serves every update, event and effect.
    /// Prop values and computed accessors (which capture them) stay per call.
    fn emit_binding_accessors(&self, code: &mut String) -> CompilerResult<()> {
        if !self.has_binding_accessors() {
            return Ok(());
        }
        writeln!(
            code,
            "    const __naosAccessors = this.#bindingAccessors ??= {{"
        )
        .map_err(format_error)?;
        for state in &self.module.states {
            writeln!(
                code,
                "      {}: __naosStateAccessor(this[__naosKernel], \"{}\"),",
                state.local_name, state.local_name
            )
            .map_err(format_error)?;
        }
        for event in &self.module.events {
            self.emit_event_binding(code, event)?;
        }
        if self.module.uses_host_helpers {
            writeln!(code, "      host: __naosHostApi(this[__naosKernel]),")
                .map_err(format_error)?;
        }
        writeln!(code, "    }};").map_err(format_error)?;
        for name in self
            .module
            .states
            .iter()
            .map(|state| state.local_name.as_str())
            .chain(
                self.module
                    .events
                    .iter()
                    .map(|event| event.local_name.as_str()),
            )
            .chain(self.module.uses_host_helpers.then_some("host"))
        {
            writeln!(code, "    const {name} = __naosAccessors.{name};").map_err(format_error)?;
        }
        Ok(())
    }

    fn emit_keyed_selector_binding(
        &self,
        code: &mut String,
        selector: &KeyedSelectorDefinition,
    ) -> CompilerResult<()> {
        writeln!(
            code,
            "    const {} = ({}) => {}() === {};",
            selector.local_name,
            selector.parameter_name,
            selector.source_name,
            selector.parameter_name
        )
        .map_err(format_error)?;
        Ok(())
    }

    fn emit_computed_binding(
        &self,
        code: &mut String,
        computed: &ComputedDefinition,
    ) -> CompilerResult<()> {
        writeln!(
            code,
            "    const {} = __naosComputedAccessor(this[__naosKernel], \"{}\", () => ({}));",
            computed.local_name, computed.local_name, computed.expression
        )
        .map_err(format_error)?;
        Ok(())
    }

    fn emit_event_binding(&self, code: &mut String, event: &EventDefinition) -> CompilerResult<()> {
        let flags = [
            ("bubbles", event.options.bubbles),
            ("cancelable", event.options.cancelable),
            ("composed", event.options.composed),
        ]
        .into_iter()
        .filter_map(|(name, value)| value.map(|value| format!("{name}: {value}")))
        .collect::<Vec<_>>();
        let options = if flags.is_empty() {
            String::new()
        } else {
            format!(", {{ {} }}", flags.join(", "))
        };
        writeln!(
            code,
            "      {}: __naosEmitter(this[__naosKernel], \"{}\"{options}),",
            event.local_name,
            escape_js_string(&event.event_name)
        )
        .map_err(format_error)?;
        Ok(())
    }

    fn emit_effects(&self, code: &mut String) -> CompilerResult<()> {
        if self.module.effects.is_empty() {
            return Ok(());
        }
        writeln!(code, "  #runEffects(dirtySources) {{").map_err(format_error)?;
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
        // Dirty checks are evaluated once per flush into locals; an effect
        // whose sources are clean costs one branch and allocates nothing.
        emit_dirty_flags(code, &effect_dependencies)?;
        let names = self.binding_names().join(", ");
        if !names.is_empty() {
            writeln!(code, "    const {{ {names} }} = this.#createBindings();")
                .map_err(format_error)?;
        }
        for (index, dependencies) in effect_dependencies.iter().enumerate() {
            let effect = &self.module.effects[index];
            let guard = match dirty_condition(dependencies) {
                Some(condition) => format!("if ({condition}) "),
                None => String::new(),
            };
            // The authored arrow is passed verbatim: its return value is the
            // cleanup, and template literal contents keep their whitespace.
            writeln!(
                code,
                "    {guard}__naosRunEffect(this[__naosKernel], {index}, null, null, {});",
                effect.callback
            )
            .map_err(format_error)?;
        }
        writeln!(code, "  }}").map_err(format_error)?;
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
        writeln!(code, "  #update(dirtySources) {{").map_err(format_error)?;
        let step_dependencies = self
            .update_steps
            .iter()
            .map(|step| step.dependencies.clone())
            .collect::<Vec<_>>();
        emit_dirty_flags(code, &step_dependencies)?;
        let names = self.binding_names().join(", ");
        if !names.is_empty() {
            writeln!(code, "    const {{ {names} }} = this.#createBindings();")
                .map_err(format_error)?;
        }
        // Steps keep their authored order. Consecutive steps that share one
        // dependency set share one guard; a step that declares locals keeps
        // its own block so merged steps cannot collide.
        let mut start = 0;
        while start < self.update_steps.len() {
            let dependencies = &self.update_steps[start].dependencies;
            let mut end = start + 1;
            while end < self.update_steps.len()
                && self.update_steps[end].dependencies == *dependencies
            {
                end += 1;
            }
            match dirty_condition(dependencies) {
                Some(condition) => writeln!(code, "    if ({condition}) {{"),
                None => writeln!(code, "    {{"),
            }
            .map_err(format_error)?;
            let merged = end - start > 1;
            for step in &self.update_steps[start..end] {
                let scoped = merged && step_declares_locals(step);
                if scoped {
                    writeln!(code, "      {{").map_err(format_error)?;
                }
                let indent = if scoped { "        " } else { "      " };
                for line in &step.lines {
                    writeln!(code, "{indent}{line}").map_err(format_error)?;
                }
                if scoped {
                    writeln!(code, "      }}").map_err(format_error)?;
                }
            }
            writeln!(code, "    }}").map_err(format_error)?;
            start = end;
        }
        writeln!(code, "  }}").map_err(format_error)?;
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
            "const __naosComponentMetadata = Object.freeze({{ packageName: \"{}\", packageVersion: {}, tagName: \"{}\" }});",
            escape_js_string(&self.module.package.name),
            package_version,
            escape_js_string(&self.module.tag_name)
        )
        .map_err(format_error)?;
            writeln!(
                code,
                "__naosDefineComponent(\"{}\", {}, __naosComponentMetadata);",
                self.module.tag_name, self.module.class_name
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
    ) -> String {
        // The HTML parser lowercases `<sVg>`; build the same element.
        let tag_name = if is_svg_root(tag_name) {
            "svg"
        } else {
            tag_name
        };
        let tag = escape_js_string(tag_name);
        match namespace {
            ElementNamespace::Svg => format!(
                "const {variable} = document.createElementNS(\"http://www.w3.org/2000/svg\", \"{tag}\");"
            ),
            // The parser lowercases MathML names, which have no mixed case.
            ElementNamespace::MathMl => format!(
                "const {variable} = document.createElementNS(\"http://www.w3.org/1998/Math/MathML\", \"{}\");",
                tag.to_ascii_lowercase()
            ),
            ElementNamespace::Html => {
                format!("const {variable} = document.createElement(\"{tag}\");")
            }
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
        self.mount_lines
            .push(self.create_dom_element(&tag_name, &variable, namespace));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));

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
        let static_role = static_string_attribute(element, "role");
        let has_aria_rowcount = element_has_named_attribute(element, "aria-rowcount");

        if lower_tag == "tr"
            && let Some(next_row_index) = self.virtual_thead_row_index.as_mut()
        {
            if !element_has_named_attribute(element, "aria-rowindex") {
                self.mount_lines.push(format!(
                    "{variable}.setAttribute(\"aria-rowindex\", \"{next_row_index}\");"
                ));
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

        let contains_virtual = element_contains_virtual_list(element);
        let header_rows = if is_table_or_grid_container(&lower_tag, static_role.as_deref()) {
            count_static_table_header_rows(element)
        } else {
            None
        };
        self.element_ancestors.push(ElementAncestor {
            tag_name: lower_tag,
            field: field.clone(),
            static_role,
            has_aria_rowcount,
            header_rows,
            contains_virtual_list: contains_virtual,
        });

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
                self.mount_lines.push(format!(
                    "{parent_variable}.append((__naosStatic{template_index} ??= __naosCreateTemplate`{}`).content.cloneNode(true));",
                    escape_js_template_literal(&self.static_templates[template_index])
                ));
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
                self.mount_lines
                    .push(format!("{parent_variable}.append({child_variable});"));
            }
            TemplateChild::List(renderer) => {
                let child_variable =
                    self.emit_list_control(renderer, ListMountTarget::CreateSpan)?;
                self.mount_lines
                    .push(format!("{parent_variable}.append({child_variable});"));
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
            .push((active_field.clone(), "false"));
        self.mount_lines
            .extend(container.create_lines(&variable, Some("show")));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));
        self.mount_lines
            .extend(container.create_lines(&content_variable, None));
        self.mount_lines
            .push(format!("this.#{content_field} = {content_variable};"));
        self.mount_lines
            .extend(container.create_lines(&fallback_variable, None));
        self.mount_lines
            .push(format!("this.#{fallback_field} = {fallback_variable};"));
        self.mount_lines.push(format!(
            "{variable}.append({content_variable}, {fallback_variable});"
        ));

        // The condition is evaluated before the branches' own steps, which
        // run only while their branch is active.
        let when_dependencies = self.dependencies_for_expression(&when);
        let active = format!("this.#{active_field}");
        self.push_update_lines(
            vec![
                format!("{active} = Boolean({when});"),
                control_flow_visibility_update(
                    &format!("this.#{content_field}"),
                    &format!("!{active}"),
                    container,
                ),
                control_flow_visibility_update(
                    &format!("this.#{fallback_field}"),
                    &active,
                    container,
                ),
            ],
            when_dependencies.clone(),
        );

        self.branch_guards
            .push((active.clone(), when_dependencies.clone()));
        let can_hoist_static = !self.svg_children
            && self.math_children == MathChildren::Outside
            && self.virtual_thead_row_index.is_none();
        let content = self.emit_children(
            &content_variable,
            &element.children,
            can_hoist_static,
            element.span,
        );
        self.branch_guards.pop();
        content?;
        if let Some(fallback) = optional_attribute(element, "fallback") {
            self.branch_guards
                .push((format!("!{active}"), when_dependencies));
            let fallback = self.emit_show_fallback(&fallback_variable, fallback, element.span);
            self.branch_guards.pop();
            fallback?;
        }

        Ok(variable)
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
                    self.mount_lines.push(format!(
                        "{fallback_variable}.append((__naosStatic{template_index} ??= __naosCreateTemplate`{}`).content.cloneNode(true));",
                        escape_js_template_literal(&self.static_templates[template_index])
                    ));
                } else {
                    let fallback_child = self.emit_element(fallback)?;
                    self.mount_lines
                        .push(format!("{fallback_variable}.append({fallback_child});"));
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
        self.mount_lines
            .extend(container.create_lines(&variable, Some("switch")));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));

        let mut branch_fields = Vec::new();
        for match_index in 0..matches.len() {
            let branch_variable = format!("{variable}Match{match_index}");
            let branch_field = format!("{field}Match{match_index}");
            self.node_fields.push(branch_field.clone());
            self.mark_field_read(&branch_field);
            self.mount_lines
                .extend(container.create_lines(&branch_variable, None));
            self.mount_lines
                .push(format!("this.#{branch_field} = {branch_variable};"));
            self.mount_lines
                .push(format!("{variable}.append({branch_variable});"));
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
                    update_lines.push(format!(
                        "{prefix}if (Boolean({when})) {selected_variable} = {match_index};"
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
        for (match_index, branch_field) in branch_fields.iter().enumerate() {
            update_lines.push(control_flow_visibility_update(
                &format!("this.#{branch_field}"),
                &format!("{selected} !== {match_index}"),
                container,
            ));
        }
        self.push_update_lines(update_lines, dependencies.clone());

        for (match_index, switch_match) in matches.iter().enumerate() {
            let branch_variable = format!("{variable}Match{match_index}");
            self.branch_guards.push((
                format!("{selected} === {match_index}"),
                dependencies.clone(),
            ));
            let can_hoist_static = !self.svg_children
                && self.math_children == MathChildren::Outside
                && self.virtual_thead_row_index.is_none();
            let branch = self.emit_children(
                &branch_variable,
                &switch_match.children,
                can_hoist_static,
                element.span,
            );
            self.branch_guards.pop();
            branch?;
        }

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
        let source_variable = format!("{field}Source");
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
        let row_template =
            self.emit_list_row_template(&renderer.template, &render_prefix, &record_variable)?;
        self.uses_list_reconciliation = true;
        if row_template.uses_event_abort_signals {
            self.uses_list_event_listeners = true;
        }
        let uses_flip = matches!(renderer.motion, Some(TemplateListMotion::Flip));
        if uses_flip {
            self.uses_motion_flip = true;
        }

        self.node_fields.push(field.clone());
        self.mark_field_read(&field);
        self.list_record_fields.push(records_field.clone());
        self.list_order_fields.push(order_field.clone());
        match target {
            ListMountTarget::ExistingParent(container) => {
                // The list owns every child of its parent element, so the rows go
                // straight into it (`tbody > tr`, not `tbody > span > tr`).
                self.mount_lines
                    .push(format!("this.#{field} = {};", container.variable));
                self.node_aliases
                    .push((field.clone(), container.field.clone()));
            }
            ListMountTarget::CreateSpan => {
                let container = self.control_container();
                self.mount_lines
                    .extend(container.create_lines(&variable, Some("for")));
                self.mount_lines
                    .push(format!("this.#{field} = {variable};"));
            }
            ListMountTarget::TemplateSpanHole => {
                // The template already contains the `display: contents` anchor
                // span and assigns `this.#{field} = holes[k]`.
            }
        }

        // One detached prototype per row shape: a new row is one deep clone
        // plus a firstChild/nextSibling walk to its dynamic holes.
        self.module_prelude_lines
            .push(format!("let {row_prototype};"));
        self.module_prelude_lines
            .push(format!("function {row_factory}() {{"));
        self.module_prelude_lines
            .push(format!("  if ({row_prototype} === undefined) {{"));
        self.module_prelude_lines
            .push("    const document = __naosInertDocument();".to_owned());
        for line in &row_template.prototype_lines {
            self.module_prelude_lines.push(format!("    {line}"));
        }
        self.module_prelude_lines.push(format!(
            "    {row_prototype} = {};",
            row_template.root_variable
        ));
        self.module_prelude_lines.push("  }".to_owned());
        self.module_prelude_lines.push(format!(
            "  return document.importNode({row_prototype}, true);"
        ));
        self.module_prelude_lines.push("}".to_owned());

        // Row creation runs once per record: listeners and keyed-selector
        // closures read the current item from the record, so a later update
        // only re-evaluates bindings and writes the values that changed.
        let names = self.binding_names().join(", ");
        let bindings_line =
            (!names.is_empty()).then(|| format!("const {{ {names} }} = this.#createBindings();"));
        // Row listeners read the bindings of the latest list update, as they
        // did when every update re-created them: the list update runs whenever
        // a binding a handler names changes. A click then allocates nothing.
        let bindings_field = format!("{field}Bindings");
        let listener_bindings_line = (!names.is_empty() && !row_template.listeners.is_empty())
            .then(|| format!("const {{ {names} }} = this.#{bindings_field};"));
        if listener_bindings_line.is_some() {
            self.list_binding_fields.push(bindings_field.clone());
        }
        let scope_lines = list_row_binding_scope_lines(renderer, &record_variable);
        let mut method = vec![format!(
            "#{create_method}({value_parameter}, {loop_index_variable}) {{"
        )];
        method.push(format!(
            "  const {} = {row_factory}();",
            row_template.root_variable
        ));
        for line in &row_template.walk_lines {
            method.push(format!("  {line}"));
        }
        let mut record_properties = vec![
            format!("node: {}", row_template.root_variable),
            format!("value: {value_parameter}"),
            format!("index: {loop_index_variable}"),
        ];
        record_properties.extend(row_template.record_properties.iter().cloned());
        if matches!(renderer.kind, TemplateListKind::IndexKeyed) {
            record_properties.push("item: null".to_owned());
        }
        method.push(format!(
            "  const {record_variable} = {{ {} }};",
            record_properties.join(", ")
        ));
        if matches!(renderer.kind, TemplateListKind::IndexKeyed) {
            method.push(format!(
                "  {record_variable}.item = () => {record_variable}.value;"
            ));
        }
        if row_template
            .listeners
            .iter()
            .any(|listener| listener.options_expression.is_some())
        {
            if let Some(line) = &bindings_line {
                method.push(format!("  {line}"));
            }
            for line in &scope_lines {
                method.push(format!("  {line}"));
            }
        }
        for listener in &row_template.listeners {
            // A handler that cannot read the invocation signal gets a
            // one-parameter wrapper, so `listen()` installs a plain listener.
            let takes_signal =
                handler_takes_signal_with_metadata(&listener.handler_expression, self.metadata);
            method.push(format!(
                "  {record_variable}.{} = __naosListen(this[__naosKernel], {}, \"{}\", {} => {{",
                listener.dispose_property,
                listener.target,
                listener.event_name,
                listener_parameters(takes_signal)
            ));
            if let Some(line) = &listener_bindings_line {
                method.push(format!("    {line}"));
            }
            for line in &scope_lines {
                method.push(format!("    {line}"));
            }
            // One entry, not one per line: re-indenting would rewrite
            // multi-line template literals inside the handler.
            method.push(format!(
                "    {}",
                handler_body_with_metadata(
                    &listener.handler_expression,
                    takes_signal.then_some("__naosEventSignal"),
                    self.metadata,
                )
            ));
            method.push(format!(
                "  }}, {});",
                listener
                    .options_expression
                    .as_deref()
                    .unwrap_or("undefined")
            ));
        }
        // A keyed binding runs outside `#update`, so it checks the branches
        // around the list itself: a hidden list keeps its rows registered.
        let outer_guard = (!self.branch_guards.is_empty()).then(|| {
            self.branch_guards
                .iter()
                .map(|(guard, _)| guard.as_str())
                .collect::<Vec<_>>()
                .join(" && ")
        });
        for binding in &row_template.bindings {
            let Some(keyed) = &binding.keyed else {
                continue;
            };
            method.push(format!(
                "  {record_variable}.{} = () => {{",
                keyed.function_property
            ));
            if let Some(guard) = &outer_guard {
                method.push(format!("    if (!({guard})) return;"));
            }
            if let Some(line) = &bindings_line {
                method.push(format!("    {line}"));
            }
            for line in &scope_lines {
                method.push(format!("    {line}"));
            }
            for line in binding.update_lines(&record_variable) {
                method.push(format!("    {line}"));
            }
            method.push("  };".to_owned());
        }
        method.push(format!("  return {record_variable};"));
        method.push("}".to_owned());
        self.list_methods.push(method);

        if let Some(virtual_config) = renderer.r#virtual.as_deref() {
            let aria_mode = self.resolve_virtual_aria_mode(
                virtual_config,
                matches!(target, ListMountTarget::ExistingParent(_)),
                &renderer.template,
                renderer.span,
            )?;
            self.virtual_lists.push(VirtualListSpec {
                field: field.clone(),
                config: virtual_config.clone(),
            });
            let mut virtual_update_lines = Vec::new();
            let driver_variable = format!("{field}Driver");
            let focused_node_variable = format!("{field}FocusedNode");
            let focused_key_variable = format!("{field}FocusedKey");
            let focused_index_variable = format!("{field}FocusedIndex");
            let focused_next_index_variable = format!("{field}FocusedNextIndex");
            let persisted_indices_variable = format!("{field}PersistedIndices");
            let segments_variable = format!("{field}Segments");
            let segment_variable = format!("{field}Segment");
            let spacer_index_variable = format!("{field}SpacerIndex");
            let retained_spacers_variable = format!("{field}RetainedSpacers");
            let prev_spacer_count_variable = format!("{field}PrevSpacerCount");
            let spacer_variable = format!("{field}Spacer");
            let prev_spacer_variable = format!("{field}PrevSpacer");

            virtual_update_lines.push(format!("const {driver_variable} = this.#{field}Virtual;"));
            virtual_update_lines.push(format!("if ({driver_variable}) {{"));
            virtual_update_lines.push(format!(
                "  const {source_variable} = ({}) ?? [];",
                renderer.each_expression
            ));
            virtual_update_lines.push(format!(
                "  const {items_variable} = Array.isArray({source_variable}) ? {source_variable} : Array.from({source_variable});"
            ));
            if listener_bindings_line.is_some() {
                virtual_update_lines.push(format!("  this.#{bindings_field} = {{ {names} }};"));
            }
            let is_measured = matches!(
                virtual_config.layout,
                TemplateListVirtualLayout::Measured(_)
            );
            let shift_variable = format!("{field}Shift");
            virtual_update_lines.push(format!(
                "  const {shift_variable} = this.#{field}ShiftNext;"
            ));
            virtual_update_lines.push(format!("  this.#{field}ShiftNext = false;"));
            virtual_update_lines.push(format!(
                "  {driver_variable}.setLength({items_variable}.length, {shift_variable});"
            ));
            if let VirtualAriaMode::TableRow {
                rowcount_target_field: Some(ref target_field),
                header_rows,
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

            let key_expr_for_lookup = match &renderer.kind {
                TemplateListKind::ItemKeyed { key } => list_key_expression(key),
                TemplateListKind::IndexKeyed => renderer.index_name.clone(),
            };
            virtual_update_lines.push(format!("  let {focused_next_index_variable} = -1;"));
            virtual_update_lines.push(format!("  let {persisted_indices_variable};"));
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
            virtual_update_lines.push(format!(
                "    if ({focused_next_index_variable} !== -1) ({persisted_indices_variable} ??= []).push({focused_next_index_variable});"
            ));
            virtual_update_lines.push("  }".to_owned());

            // Persisted keys resolve to indices once per items array and after each
            // persist()/unpersist(), which clear the cached array. Scroll flushes reuse them
            // (#386). Non-array iterables get a fresh array per flush and rescan as before.
            // Only a key built from the row's own item and index can be cached per array. Any
            // other name, `this`, or call may read state that changes while the array keeps
            // its reference, so those keys rescan on every update.
            let key_is_row_local = match &renderer.kind {
                TemplateListKind::ItemKeyed {
                    key: TemplateListKey::Expression(key),
                } => is_row_local_key_with_metadata(
                    key,
                    &renderer.item_name,
                    &renderer.index_name,
                    self.metadata,
                ),
                _ => true,
            };
            let rescan_condition = if key_is_row_local {
                format!("this.#{field}PersistedSource !== {items_variable}")
            } else {
                "true".to_owned()
            };
            virtual_update_lines.push(format!("  if (this.#{field}Persisted.size > 0) {{"));
            virtual_update_lines.push(format!("    if ({rescan_condition}) {{"));
            virtual_update_lines.push(format!(
                "      this.#{field}PersistedSource = {items_variable};"
            ));
            virtual_update_lines.push(format!("      this.#{field}PersistedAt = [];"));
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
                "        if (this.#{field}Persisted.has({key_expr_for_lookup})) this.#{field}PersistedAt.push({loop_index_variable});"
            ));
            virtual_update_lines.push("      }".to_owned());
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push(format!(
                "    {persisted_indices_variable} = {persisted_indices_variable} ? [...{persisted_indices_variable}, ...this.#{field}PersistedAt] : this.#{field}PersistedAt;"
            ));
            virtual_update_lines.push("  }".to_owned());

            virtual_update_lines.push(format!(
                "  const {segments_variable} = {driver_variable}.segments({persisted_indices_variable});"
            ));
            let mut dispose_lines = list_dispose_lines(&row_template, &stale_record_variable);
            if is_measured {
                dispose_lines.push(format!(
                    "{driver_variable}.unobserveRow({stale_record_variable}.node);"
                ));
            }
            let duplicates = matches!(renderer.kind, TemplateListKind::ItemKeyed { .. })
                .then(|| ListDuplicateKeys::new(&field, !dispose_lines.is_empty()));
            if let Some(duplicates) = &duplicates {
                self.uses_duplicate_key_warning = true;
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
                "      const {spacer_variable} = __naosVirtualSyncSpacer(this.#{field}, {prev_spacer_variable}, {segment_variable}.size);"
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
                TemplateListKind::ItemKeyed { key } => {
                    let key_expression = list_key_expression(key);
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
            let item_accessor_line = matches!(renderer.kind, TemplateListKind::IndexKeyed)
                .then(|| format!("const {} = {record_variable}.item;", renderer.item_name));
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
            if let Some(line) = &item_accessor_line {
                virtual_update_lines.push(format!("        {line}"));
            }
            for binding in &row_template.bindings {
                for line in binding.create_lines(&record_variable) {
                    virtual_update_lines.push(format!("        {line}"));
                }
                if let Some(keyed) = &binding.keyed {
                    virtual_update_lines.push(format!(
                        "        {record_variable}.{} = {};",
                        keyed.key_property, keyed.key_expression
                    ));
                    virtual_update_lines.push(format!(
                        "        __naosRegisterKeyedBinding(this[__naosKernel], \"{}\", {record_variable}.{}, {record_variable}.{});",
                        escape_js_string(&keyed.selector_name),
                        keyed.key_property,
                        keyed.function_property
                    ));
                }
            }
            let patch_arguments = self.emit_list_patch_method(
                renderer,
                &row_template,
                &patch_method,
                &record_variable,
                &value_parameter,
                &loop_index_variable,
                &item_value,
                item_accessor_line.as_deref(),
            );
            virtual_update_lines.push("      } else {".to_owned());
            virtual_update_lines.push(format!("        {retained_variable} += 1;"));
            virtual_update_lines.push(format!(
                "        this.#{patch_method}({});",
                patch_arguments.join(", ")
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
            }

            virtual_update_lines.push(format!(
                "  this.#{records_field} = {next_records_variable};"
            ));
            // Every row has a record and a node of its own, duplicate keys
            // included, so the previous order always describes the container.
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
                for line in list_row_binding_scope_lines(renderer, &record_variable) {
                    virtual_update_lines.push(format!("    {line}"));
                }
                for binding in &row_template.refs {
                    virtual_update_lines.push(format!(
                        "    {record_variable}.{}({});",
                        binding.property,
                        binding.argument()
                    ));
                }
                virtual_update_lines.push("  }".to_owned());
            }

            // Lazy focusout cleanup (Option B2): only watch when the focused row is pinned outside [start, end).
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
                "      this.#{field}FocusCleanup = __naosVirtualWatchPinnedFocusOut({record_variable}.node, () => {{ this.#{field}FocusCleanup = undefined; this.#{field}FocusPinnedNode = undefined; __naosMarkStructuralDirty(this[__naosKernel], \"#vlist:{field}\"); __naosScheduleFlush(this[__naosKernel]); }}, __naosLifecycleSignal(this[__naosKernel]));"
            ));
            virtual_update_lines.push("    }".to_owned());
            virtual_update_lines.push(format!("  }} else if (this.#{field}FocusCleanup) {{"));
            virtual_update_lines.push(format!("    this.#{field}FocusCleanup();"));
            virtual_update_lines.push(format!("    this.#{field}FocusCleanup = undefined;"));
            virtual_update_lines.push(format!("    this.#{field}FocusPinnedNode = undefined;"));
            virtual_update_lines.push("  }".to_owned());
            virtual_update_lines.push(format!("  this.#{field}Count = {items_variable}.length;"));
            if let Some(on_range_change) = &virtual_config.on_range_change {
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
                virtual_update_lines.push(format!(
                    "    const {range_cb_variable} = ({on_range_change});"
                ));
                virtual_update_lines.push(format!(
                    "    if (typeof {range_cb_variable} === \"function\") {{"
                ));
                virtual_update_lines.push(format!(
                    "      queueMicrotask(() => {{ {range_cb_variable}({{ start: {range_start_variable}, end: {range_end_variable}, count: {range_count_variable} }}); }});"
                ));
                virtual_update_lines.push("    }".to_owned());
                virtual_update_lines.push("  }".to_owned());
            }
            virtual_update_lines.push("}".to_owned());

            let dependencies =
                match self.dependencies_for_list_renderer(renderer, &row_template.refs) {
                    ReactiveDependencies::Known(mut sources) => {
                        sources.insert(format!("#vlist:{field}"));
                        ReactiveDependencies::Known(sources)
                    }
                    ReactiveDependencies::Unknown => ReactiveDependencies::Unknown,
                };
            self.push_update_lines(virtual_update_lines, dependencies);
            return Ok(variable);
        }

        let mut update_lines = vec![
            format!(
                "const {source_variable} = ({}) ?? [];",
                renderer.each_expression
            ),
            format!(
                "const {items_variable} = Array.isArray({source_variable}) ? {source_variable} : Array.from({source_variable});"
            ),
        ];
        if listener_bindings_line.is_some() {
            update_lines.push(format!("this.#{bindings_field} = {{ {names} }};"));
        }
        if uses_flip {
            // Rows only move when the key order or the set of keys changes, so
            // compare the new keys with the previous order first and measure
            // every row only then (#454). An update that just patches rows
            // (a text change, say) reads no layout and starts no animation.
            // Index keys never reorder: only a length change moves rows. After
            // an update with duplicate keys (#236) the records map holds fewer
            // keys than there were rows, so the next update always measures.
            let flip_keys_variable = format!("{field}FlipKeys");
            update_lines.push(format!("let {flip_rects_variable};"));
            update_lines.push(format!(
                "let {flip_keys_variable} = {items_variable}.length !== this.#{records_field}.size || this.#{records_field}.size !== this.#{order_field}.length ? undefined : this.#{records_field}.keys();"
            ));
            if let TemplateListKind::ItemKeyed { key } = &renderer.kind {
                let key_expression = list_key_expression(key);
                update_lines.push(format!(
                    "for (let {loop_index_variable} = 0; {flip_keys_variable} !== undefined && {loop_index_variable} < {items_variable}.length; {loop_index_variable} += 1) {{"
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
                    "  if (({key_expression}) !== {flip_keys_variable}.next().value) {flip_keys_variable} = undefined;"
                ));
                update_lines.push("}".to_owned());
            }
            update_lines.push(format!("if ({flip_keys_variable} === undefined) {{"));
            update_lines.push(format!("  {flip_rects_variable} = new Map();"));
            update_lines.push(format!(
                "  for (const {flip_record_variable} of this.#{records_field}.values()) {{"
            ));
            update_lines.push(format!(
                "    {flip_rects_variable}.set({flip_record_variable}.node, {flip_record_variable}.node.getBoundingClientRect());"
            ));
            update_lines.push("  }".to_owned());
            update_lines.push("}".to_owned());
        }
        let dispose_lines = list_dispose_lines(&row_template, &stale_record_variable);
        let duplicates = matches!(renderer.kind, TemplateListKind::ItemKeyed { .. })
            .then(|| ListDuplicateKeys::new(&field, !dispose_lines.is_empty()));
        if let Some(duplicates) = &duplicates {
            self.uses_duplicate_key_warning = true;
            if duplicates.local.is_some() {
                self.list_duplicate_fields.push(duplicates.field.clone());
            }
        }
        update_lines.extend([
            format!("const {previous_records_variable} = this.#{records_field};"),
            format!("const {next_records_variable} = new Map();"),
            format!("const {nodes_variable} = [];"),
            format!("let {retained_variable} = 0;"),
        ]);
        if let Some(local) = duplicates
            .as_ref()
            .and_then(|duplicates| duplicates.local.as_ref())
        {
            update_lines.push(format!("let {local};"));
        }
        update_lines.extend([
            format!(
                "for (let {loop_index_variable} = 0; {loop_index_variable} < {items_variable}.length; {loop_index_variable} += 1) {{"
            ),
            format!("  const {} = {loop_index_variable};", renderer.index_name),
        ]);
        let item_value = match &renderer.kind {
            TemplateListKind::ItemKeyed { key } => {
                let key_expression = list_key_expression(key);
                update_lines.push(format!(
                    "  const {} = {items_variable}[{loop_index_variable}];",
                    renderer.item_name
                ));
                update_lines.push(format!("  const {render_prefix}Key = {key_expression};"));
                renderer.item_name.clone()
            }
            TemplateListKind::IndexKeyed => {
                update_lines.push(format!(
                    "  const {render_prefix}Key = {loop_index_variable};"
                ));
                format!("{items_variable}[{loop_index_variable}]")
            }
        };
        let item_accessor_line = matches!(renderer.kind, TemplateListKind::IndexKeyed)
            .then(|| format!("const {} = {record_variable}.item;", renderer.item_name));
        let key_variable = format!("{render_prefix}Key");
        match &duplicates {
            Some(duplicates) => update_lines.extend(
                duplicates
                    .lookup_lines(
                        &record_variable,
                        &key_variable,
                        &previous_records_variable,
                        &next_records_variable,
                    )
                    .map(|line| format!("  {line}")),
            ),
            None => update_lines.push(format!(
                "  let {record_variable} = {previous_records_variable}.get({key_variable});"
            )),
        }
        update_lines.extend([
            format!("  if ({record_variable} === undefined) {{"),
            format!(
                "    {record_variable} = this.#{create_method}({item_value}, {loop_index_variable});"
            ),
        ]);
        if let Some(line) = &item_accessor_line {
            update_lines.push(format!("    {line}"));
        }
        for binding in &row_template.bindings {
            for line in binding.create_lines(&record_variable) {
                update_lines.push(format!("    {line}"));
            }
            if let Some(keyed) = &binding.keyed {
                update_lines.push(format!(
                    "    {record_variable}.{} = {};",
                    keyed.key_property, keyed.key_expression
                ));
                update_lines.push(format!(
                    "    __naosRegisterKeyedBinding(this[__naosKernel], \"{}\", {record_variable}.{}, {record_variable}.{});",
                    escape_js_string(&keyed.selector_name),
                    keyed.key_property,
                    keyed.function_property
                ));
            }
        }
        // A retained row is patched in its own method. Keeping that code out of
        // `#update` keeps `#update` small, which V8 optimizes much sooner; with
        // the patch code inline, removing 1,000 rows took about 20% longer.
        let mut patch_body = Vec::new();
        let (value_name, index_name) = match &renderer.kind {
            TemplateListKind::ItemKeyed { .. } => {
                (renderer.item_name.clone(), loop_index_variable.clone())
            }
            TemplateListKind::IndexKeyed => (value_parameter, renderer.index_name.clone()),
        };
        patch_body.push(format!("{record_variable}.value = {value_name};"));
        patch_body.push(format!("{record_variable}.index = {index_name};"));
        if let Some(line) = &item_accessor_line {
            patch_body.push(line.clone());
        }
        let index_line_position = patch_body.len();
        for binding in &row_template.bindings {
            patch_body.extend(binding.update_lines(&record_variable));
            if let Some(keyed) = &binding.keyed {
                let key_variable = format!("{}Next", keyed.key_property);
                let selector = escape_js_string(&keyed.selector_name);
                patch_body.push(format!("const {key_variable} = {};", keyed.key_expression));
                patch_body.push(format!(
                    "if ({key_variable} !== {record_variable}.{}) {{",
                    keyed.key_property
                ));
                patch_body.push(format!(
                    "  __naosUnregisterKeyedBinding(this[__naosKernel], \"{selector}\", {record_variable}.{}, {record_variable}.{});",
                    keyed.key_property, keyed.function_property
                ));
                patch_body.push(format!(
                    "  {record_variable}.{} = {key_variable};",
                    keyed.key_property
                ));
                patch_body.push(format!(
                    "  __naosRegisterKeyedBinding(this[__naosKernel], \"{selector}\", {key_variable}, {record_variable}.{});",
                    keyed.function_property
                ));
                patch_body.push("}".to_owned());
            }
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
        // The patch code reads the component bindings `#update` destructured;
        // pass the ones it names. The row's own item and index shadow them.
        let patch_text = patch_body.join("\n");
        let patch_bindings: Vec<String> = self
            .binding_names()
            .into_iter()
            .filter(|name| {
                *name != renderer.item_name
                    && *name != renderer.index_name
                    && mentions_identifier(&patch_text, name)
            })
            .collect();
        let mut patch_parameters = vec![record_variable.clone(), value_name, index_name];
        patch_parameters.extend(patch_bindings.iter().cloned());
        let mut patch_arguments = vec![record_variable.clone(), item_value, loop_index_variable];
        patch_arguments.extend(patch_bindings);
        let mut patch_lines = vec![format!(
            "#{patch_method}({}) {{",
            patch_parameters.join(", ")
        )];
        patch_lines.extend(patch_body.into_iter().map(|line| format!("  {line}")));
        patch_lines.push("}".to_owned());
        self.list_methods.push(patch_lines);

        update_lines.push("  } else {".to_owned());
        update_lines.push(format!("    {retained_variable} += 1;"));
        update_lines.push(format!(
            "    this.#{patch_method}({});",
            patch_arguments.join(", ")
        ));
        update_lines.push("  }".to_owned());
        match &duplicates {
            Some(duplicates) => update_lines.extend(
                duplicates
                    .store_lines(
                        &record_variable,
                        &key_variable,
                        &next_records_variable,
                        &field,
                    )
                    .into_iter()
                    .map(|line| format!("  {line}")),
            ),
            None => update_lines.push(format!(
                "  {next_records_variable}.set({key_variable}, {record_variable});"
            )),
        }
        update_lines.push(format!("  {nodes_variable}.push({record_variable}.node);"));
        update_lines.push("}".to_owned());

        if !dispose_lines.is_empty() {
            // A previous record is reused at most once, so every one of them
            // was retained exactly when the counts match; only then skip the scan.
            update_lines.push(format!(
                "if ({retained_variable} !== {previous_records_variable}.size) {{"
            ));
            update_lines.push(format!(
                "  for (const [{stale_key_variable}, {stale_record_variable}] of {previous_records_variable}) {{"
            ));
            update_lines.push(format!(
                "    if ({next_records_variable}.get({stale_key_variable}) !== {stale_record_variable}) {{"
            ));
            for line in &dispose_lines {
                update_lines.push(format!("      {line}"));
            }
            update_lines.push("    }".to_owned());
            update_lines.push("  }".to_owned());
            update_lines.push("}".to_owned());
            if let Some(duplicates) = &duplicates {
                update_lines
                    .extend(duplicates.release_lines(&stale_record_variable, &dispose_lines));
            }
        }
        update_lines.push(format!("this.#{records_field} = {next_records_variable};"));
        // Every row has a record and a node of its own, duplicate keys
        // included, so the previous order always describes the container.
        update_lines.push(format!(
            "__naosReconcileKeyedNodes(this.#{field}, {nodes_variable}, this.#{order_field}, {retained_variable});"
        ));
        update_lines.push(format!("this.#{order_field} = {nodes_variable};"));
        // A ref can read DOM order or register the element with another library.
        // Run it after reconciliation, with the current item and index in scope.
        if !row_template.refs.is_empty() {
            let rows = duplicates.as_ref().map_or_else(
                || format!("{next_records_variable}.values()"),
                |duplicates| duplicates.rows_expression(&next_records_variable),
            );
            update_lines.push(format!("for (const {record_variable} of {rows}) {{"));
            update_lines.extend(list_row_binding_scope_lines(renderer, &record_variable));
            for binding in &row_template.refs {
                update_lines.push(format!(
                    "  {record_variable}.{}({});",
                    binding.property,
                    binding.argument()
                ));
            }
            update_lines.push("}".to_owned());
        }
        if uses_flip {
            update_lines.push(format!(
                "if ({flip_rects_variable} !== undefined) __naosFlipMovedElements({flip_rects_variable});"
            ));
        }
        self.push_update_lines(
            update_lines,
            self.dependencies_for_list_renderer(renderer, &row_template.refs),
        );

        Ok(variable)
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_list_patch_method(
        &mut self,
        renderer: &ListRenderer,
        row_template: &ListRowTemplate,
        patch_method: &str,
        record_variable: &str,
        value_parameter: &str,
        loop_index_variable: &str,
        item_value: &str,
        item_accessor_line: Option<&str>,
    ) -> Vec<String> {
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
        for binding in &row_template.bindings {
            patch_body.extend(binding.update_lines(record_variable));
            if let Some(keyed) = &binding.keyed {
                let key_variable = format!("{}Next", keyed.key_property);
                let selector = escape_js_string(&keyed.selector_name);
                patch_body.push(format!("const {key_variable} = {};", keyed.key_expression));
                patch_body.push(format!(
                    "if ({key_variable} !== {record_variable}.{}) {{",
                    keyed.key_property
                ));
                patch_body.push(format!(
                    "  __naosUnregisterKeyedBinding(this[__naosKernel], \"{selector}\", {record_variable}.{}, {record_variable}.{});",
                    keyed.key_property, keyed.function_property
                ));
                patch_body.push(format!(
                    "  {record_variable}.{} = {key_variable};",
                    keyed.key_property
                ));
                patch_body.push(format!(
                    "  __naosRegisterKeyedBinding(this[__naosKernel], \"{selector}\", {key_variable}, {record_variable}.{});",
                    keyed.function_property
                ));
                patch_body.push("}".to_owned());
            }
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
        let patch_text = patch_body.join("\n");
        let patch_bindings: Vec<String> = self
            .binding_names()
            .into_iter()
            .filter(|name| {
                *name != renderer.item_name
                    && *name != renderer.index_name
                    && mentions_identifier(&patch_text, name)
            })
            .collect();
        let mut patch_parameters = vec![record_variable.to_owned(), value_name, index_name];
        patch_parameters.extend(patch_bindings.iter().cloned());
        let mut patch_arguments = vec![
            record_variable.to_owned(),
            item_value.to_owned(),
            loop_index_variable.to_owned(),
        ];
        patch_arguments.extend(patch_bindings);
        let mut patch_lines = vec![format!(
            "#{patch_method}({}) {{",
            patch_parameters.join(", ")
        )];
        patch_lines.extend(patch_body.into_iter().map(|line| format!("  {line}")));
        patch_lines.push("}".to_owned());
        self.list_methods.push(patch_lines);
        patch_arguments
    }

    fn resolve_virtual_aria_mode(
        &self,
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

        let Some(parent) = self.element_ancestors.last() else {
            return Err(unsupported_with_code_at(
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "Cannot determine ARIA list or grid semantics for a root-level virtual <For>; wrap it in a list (`<ul>`, `<ol>`, `role=\"listbox\"`) or table/grid container.",
                DIAGNOSTIC_HINT_LISTS,
                span,
            ));
        };

        let parent_role = parent.static_role.as_deref();
        let is_table_body_or_grid = matches!(parent.tag_name.as_str(), "tbody" | "table")
            || matches!(
                parent_role,
                Some("grid" | "table" | "treegrid" | "rowgroup")
            );

        if is_table_body_or_grid {
            let table_ancestor = self.element_ancestors.iter().rev().find(|ancestor| {
                is_table_or_grid_container(&ancestor.tag_name, ancestor.static_role.as_deref())
            });
            let write_rowindex = !element_has_named_attribute(row_template, "aria-rowindex");
            let header_rows = if let Some(explicit) = config.header_rows {
                explicit
            } else if let Some(ancestor) = table_ancestor {
                if let Some(counted) = ancestor.header_rows {
                    counted
                } else if !write_rowindex {
                    0
                } else {
                    return Err(unsupported_with_code_at(
                        DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                        "Virtual table/grid header rows cannot be counted statically; pass `headerRows` in `virtual` options or set `aria-rowindex` explicitly.",
                        DIAGNOSTIC_HINT_LISTS,
                        span,
                    ));
                }
            } else if !write_rowindex {
                0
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

        let is_list_container = matches!(parent_role, Some("listbox" | "menu" | "tree" | "list"))
            || matches!(parent.tag_name.as_str(), "ul" | "ol");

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
            "Cannot determine ARIA list or grid semantics for virtual <For>; add a static `role` (for example `role=\"listbox\"`, `role=\"list\"`, or `role=\"grid\"`) or render inside `<ul>`, `<ol>`, or `<tbody>`.",
            DIAGNOSTIC_HINT_LISTS,
            span,
        ))
    }

    fn emit_list_row_template(
        &mut self,
        element: &TemplateElement,
        prefix: &str,
        record_variable: &str,
    ) -> CompilerResult<ListRowTemplate> {
        let mut build = ListRowBuild {
            prefix: prefix.to_owned(),
            record_variable: record_variable.to_owned(),
            next_index: 0,
            prototype_lines: Vec::new(),
            nodes: Vec::new(),
            record_properties: Vec::new(),
            record_targets: BTreeSet::new(),
            bindings: Vec::new(),
            listeners: Vec::new(),
            refs: Vec::new(),
            guards: Vec::new(),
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
            prototype_lines: build.prototype_lines,
            walk_lines,
            record_properties: build.record_properties,
            uses_event_abort_signals: !build.listeners.is_empty(),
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

    fn push_list_row_binding(
        &self,
        build: &mut ListRowBuild,
        expression: &str,
        write: ListRowWrite,
    ) {
        let index = build.bindings.len();
        let cache_property = format!("{}Value{index}", build.prefix);
        if !matches!(write, ListRowWrite::Statement(_)) {
            build
                .record_properties
                .push(format!("{cache_property}: undefined"));
        }
        let keyed = keyed_selector_use_for_expression(expression, &self.module.keyed_selectors)
            .map(|keyed_selector| {
                let function_property = format!("{}Binding{index}", build.prefix);
                build
                    .record_properties
                    .push(format!("{function_property}: null"));
                build
                    .record_properties
                    .push(format!("{function_property}Key: undefined"));
                // Inside an inactive branch the key is not evaluated either.
                let key_expression = match build.guard() {
                    Some(guard) => format!(
                        "({guard}) ? ({}) : undefined",
                        keyed_selector.key_expression
                    ),
                    None => keyed_selector.key_expression,
                };
                ListRowKeyedBinding {
                    selector_name: keyed_selector.selector_name,
                    key_expression,
                    key_property: format!("{function_property}Key"),
                    function_property,
                }
            });
        build.push_binding(write, cache_property, keyed);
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
            .prototype_lines
            .push(self.create_dom_element(&tag_name, &variable, namespace));
        let node = build.nodes.len();
        build.nodes.push(ListRowNode {
            variable: variable.clone(),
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
                    build.prototype_lines.push(format!(
                        "{parent}.append({});",
                        build.nodes[child_node].variable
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
        let target = build.nodes[text_node].variable.clone();
        list_row_target(build, text_node);
        let value = self.child_text(trimmed);
        self.push_list_row_binding(build, expression, ListRowWrite::Text { target, value });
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
        let container = self.control_container();
        let show = list_row_control_node(build, parent_node, parent, container, Some("show"));
        let show_variable = build.nodes[show].variable.clone();
        let content = list_row_control_node(build, show, &show_variable, container, None);
        let fallback = list_row_control_node(build, show, &show_variable, container, None);
        list_row_target(build, content);
        list_row_target(build, fallback);
        let content_variable = build.nodes[content].variable.clone();
        let fallback_variable = build.nodes[fallback].variable.clone();
        let record = build.record_variable.clone();
        let active_property = format!("{show_variable}Active");
        build
            .record_properties
            .push(format!("{active_property}: false"));
        let active = format!("{record}.{active_property}");
        build.push_binding(
            ListRowWrite::Statement(format!(
                "{active} = Boolean({when}); {} {}",
                control_flow_visibility_update(
                    &format!("{record}.{content_variable}"),
                    &format!("!{active}"),
                    container,
                ),
                control_flow_visibility_update(
                    &format!("{record}.{fallback_variable}"),
                    &active,
                    container,
                ),
            )),
            String::new(),
            None,
        );

        build.guards.push(active.clone());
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
        build.guards.push(format!("!{active}"));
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
        let selected_property = format!("{switch_variable}Selected");
        build
            .record_properties
            .push(format!("{selected_property}: -1"));
        let selected = format!("{record}.{selected_property}");
        let mut statement = format!("{selected} = -1;");
        for (match_index, switch_match) in matches.iter().enumerate() {
            let prefix = if match_index == 0 { " " } else { " else " };
            match &switch_match.when {
                Some(when) => statement.push_str(&format!(
                    "{prefix}if (Boolean({when})) {selected} = {match_index};"
                )),
                None => {
                    statement.push_str(&format!("{prefix}{selected} = {match_index};"));
                    break;
                }
            }
        }
        for (match_index, &branch) in branches.iter().enumerate() {
            statement.push(' ');
            statement.push_str(&control_flow_visibility_update(
                &format!("{record}.{}", build.nodes[branch].variable),
                &format!("{selected} !== {match_index}"),
                container,
            ));
        }
        build.push_binding(ListRowWrite::Statement(statement), String::new(), None);

        for (match_index, switch_match) in matches.iter().enumerate() {
            let branch = branches[match_index];
            let branch_variable = build.nodes[branch].variable.clone();
            build.guards.push(format!("{selected} === {match_index}"));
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
                let spread_cache = format!("{variable}Spread{}", build.bindings.len());
                build.record_properties.push(format!(
                    "{spread_cache}: {{ names: new Set(), listeners: new Map(), styles: new Set(), raw: false }}"
                ));
                list_row_target(build, node);
                build.push_binding(
                    ListRowWrite::Statement(format!(
                        "__naosApplySpreadAttributes({record}.{variable}, {record}.{spread_cache}, {expression});"
                    )),
                    String::new(),
                    None,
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
            self.uses_row_refs = true;
            let property = format!("{variable}Ref");
            build.nodes[node].needed = true;
            build.record_properties.push(format!(
                "{property}: __naosCreateRowRef(this[__naosKernel], {variable})"
            ));
            build.refs.push(RowRefBinding {
                property,
                expression: expression.clone(),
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
            let dispose_property = format!(
                "{variable}Listener{}Dispose",
                identifier_fragment(&event_name)
            );
            build.nodes[node].needed = true;
            build
                .record_properties
                .push(format!("{dispose_property}: null"));
            build.listeners.push(ListRowListener {
                target: variable,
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
            let style_cache = format!("{variable}StyleCache");
            build.record_properties.push(format!(
                "{style_cache}: {{ styles: new Set(), raw: false }}"
            ));
            list_row_target(build, node);
            self.push_list_row_binding(
                build,
                expression,
                ListRowWrite::Statement(format!(
                    "__naosApplyStyleValue({record}.{variable}, {record}.{style_cache}, ({expression}));"
                )),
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
                build.prototype_lines.push(set_attribute_statement(
                    &variable,
                    &attribute_name,
                    &value,
                    namespace,
                ));
                if follows_spread {
                    list_row_target(build, node);
                    build.push_binding(
                        ListRowWrite::Statement(set_attribute_statement(
                            &format!("{record}.{variable}"),
                            &attribute_name,
                            &value,
                            namespace,
                        )),
                        String::new(),
                        None,
                    );
                }
            }
            AttributeValue::Expression(expression) => {
                list_row_target(build, node);
                // Live properties are re-applied on every row update, as before.
                // So is every attribute of an element with a spread: the spread
                // rewrites or removes the same name on each update, so a cached
                // value cannot tell when the explicit attribute needs restoring.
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
                    let target = format!("{record}.{variable}");
                    ListRowWrite::Statement(if child_writer {
                        self.child_component_attribute_update(
                            &target,
                            &variable,
                            &attribute_name,
                            name,
                            expression,
                        )
                    } else {
                        if namespace.is_some() {
                            self.uses_set_attr_ns = true;
                        } else {
                            self.uses_set_attr = true;
                        }
                        dynamic_attribute_update(
                            &target,
                            &variable,
                            &element.tag_name,
                            &attribute_name,
                            expression,
                            namespace,
                        )
                    })
                } else {
                    let initially_present = element_has_static_attribute(
                        element,
                        &attribute_name,
                        is_component_element,
                    );
                    // A Naos child receives the cached value through
                    // `setChildAttr()`, so its flush is batched to the end of
                    // the parent's update pass.
                    if child_writer {
                        self.uses_set_child_attr = true;
                    }
                    ListRowWrite::Attribute {
                        target: variable,
                        name: attribute_name.clone(),
                        prop: (child_writer && attribute_name != *name).then(|| name.clone()),
                        expression: expression.clone(),
                        remove_false: !attribute_name.starts_with("aria-"),
                        initially_present,
                        child_component: child_writer,
                        namespace,
                    }
                };
                self.push_list_row_binding(build, expression, write);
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
        self.ref_lines.push("{".to_owned());
        let names = self.binding_names().join(", ");
        if !names.is_empty() {
            self.ref_lines
                .push(format!("  const {{ {names} }} = this.#createBindings();"));
        }
        self.ref_lines
            .push(format!("  ({expression})({field_reference});"));
        self.ref_lines.push("}".to_owned());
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
                self.push_update_line(
                    format!(
                        "__naosApplySpreadAttributes({field_reference}, this.#{spread_field}, {expression});"
                    ),
                    self.dependencies_for_expression(expression),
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
            let body = handler_body_with_metadata(
                &event_handler.handler_expression,
                takes_signal.then_some("__naosEventSignal"),
                self.metadata,
            );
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
            let names = self.binding_names().join(", ");
            if !names.is_empty() {
                self.listener_lines
                    .push(format!("  const {{ {names} }} = this.#createBindings();"));
            }
            // One entry, not one per line: re-indenting would rewrite
            // multi-line template literals inside the handler.
            self.listener_lines.push(format!("  {body}"));
            match &event_handler.options_expression {
                Some(options) => {
                    self.listener_lines.push(format!("}}, {options});"));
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
            self.form_enhancement_lines
                .push(format!("const {action_variable} = ({expression});"));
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
                let mut values = Vec::new();
                let mut writes = Vec::new();
                for (index, (property, value)) in entries.iter().enumerate() {
                    let local = format!("{field_name}_style{index}_value");
                    let cache = format!("{field_name}Style{index}");
                    self.style_value_fields.push(cache.clone());
                    values.push(format!("{local} = ({value})"));
                    writes.push(format!(
                        "this.#{cache} = __naosSetStyleProp({field_reference}, \"{}\", {local}, this.#{cache});",
                        escape_js_string(property)
                    ));
                }
                self.push_update_line(
                    format!("const {}; {}", values.join(", "), writes.join(" ")),
                    self.dependencies_for_expression(expression),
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
            self.push_update_line(
                format!(
                    "__naosApplyStyleValue({field_reference}, this.#{style_cache}, ({expression}));"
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
                self.mount_lines.push(set_attribute_statement(
                    variable,
                    &attribute_name,
                    &value,
                    namespace,
                ));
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
                let line = if child_writer {
                    self.child_component_attribute_update(
                        field_reference,
                        field_name,
                        &attribute_name,
                        name,
                        expression,
                    )
                } else {
                    if namespace.is_some() {
                        self.uses_set_attr_ns = true;
                    } else {
                        self.uses_set_attr = true;
                    }
                    let diffed = (dependencies == ReactiveDependencies::Unknown
                        && !self.element_has_spread)
                        .then(|| {
                            diffed_attribute_update(
                                field_reference,
                                field_name,
                                &attribute_name,
                                expression,
                                namespace,
                            )
                        })
                        .flatten();
                    diffed.unwrap_or_else(|| {
                        dynamic_attribute_update(
                            field_reference,
                            field_name,
                            element_tag,
                            &attribute_name,
                            expression,
                            namespace,
                        )
                    })
                };
                self.push_update_line(line, dependencies);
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
                    let text = self.child_text(trimmed);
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
            self.mount_lines.push(format!(
                "const {variable} = document.createTextNode({literal});"
            ));
            self.mount_lines
                .push(format!("this.#{field} = {variable};"));
            self.mount_lines
                .push(format!("{parent_variable}.append({variable});"));
            self.static_text_fields.push((field, literal));
            return Ok(());
        }
        let expression = parts.join(" + ");
        self.mount_lines
            .push(format!("const {variable} = document.createTextNode(\"\");"));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));
        self.mount_lines
            .push(format!("{parent_variable}.append({variable});"));
        let dependencies = expressions
            .into_iter()
            .fold(ReactiveDependencies::Known(BTreeSet::new()), |acc, expr| {
                merge_dependencies(acc, &self.dependencies_for_expression(expr))
            });
        self.mark_field_read(&field);
        self.push_update_line(
            dynamic_text_update(&field, &expression, &dependencies),
            dependencies,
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
        self.mount_lines.push(format!(
            "const {variable} = document.createTextNode({literal});"
        ));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));
        self.mount_lines
            .push(format!("{parent_variable}.append({variable});"));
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
        self.mount_lines
            .push(format!("const {variable} = document.createTextNode(\"\");"));
        self.mount_lines
            .push(format!("this.#{field} = {variable};"));
        self.mount_lines
            .push(format!("{parent_variable}.append({variable});"));
        let dependencies = self.dependencies_for_expression(trimmed);
        let text = self.child_text(trimmed);
        self.mark_field_read(&field);
        self.push_update_line(
            dynamic_text_update(&field, &text, &dependencies),
            dependencies,
        );
        Ok(())
    }
}

/// Local holding whether `source` is dirty in the current flush.
fn dirty_flag_name(source: &str) -> String {
    let mut name = String::from("__naosDirty_");
    for ch in source.chars() {
        if is_dependency_identifier_char(ch) {
            name.push(ch);
        } else {
            name.push_str(&format!("_u{:x}_", ch as u32));
        }
    }
    name
}

/// Guard expression for a dependency set, or `None` when it runs on every flush.
fn dirty_condition(dependencies: &ReactiveDependencies) -> Option<String> {
    match dependencies {
        ReactiveDependencies::Unknown => None,
        ReactiveDependencies::Known(sources) if sources.is_empty() => Some("__naosFull".to_owned()),
        ReactiveDependencies::Known(sources) => Some(
            sources
                .iter()
                .map(|source| dirty_flag_name(source))
                .collect::<Vec<_>>()
                .join(" || "),
        ),
    }
}

/// Emits one dirty-check local per source read by the given guards, plus an
/// early return when every guard is known to be clean. `dirtySources` is
/// `null` for a full pass, which makes every flag true.
fn emit_dirty_flags(
    code: &mut String,
    dependencies: &[ReactiveDependencies],
) -> CompilerResult<()> {
    let mut sources = BTreeSet::new();
    let mut has_known = false;
    let mut has_unknown = false;
    for dependency in dependencies {
        match dependency {
            ReactiveDependencies::Known(known) => {
                has_known = true;
                sources.extend(known.iter().map(String::as_str));
            }
            ReactiveDependencies::Unknown => has_unknown = true,
        }
    }
    if !has_known {
        return Ok(());
    }
    writeln!(code, "    const __naosFull = dirtySources === null;").map_err(format_error)?;
    for source in &sources {
        writeln!(
            code,
            "    const {} = __naosFull || dirtySources.has(\"{}\");",
            dirty_flag_name(source),
            escape_js_string(source)
        )
        .map_err(format_error)?;
    }
    if !has_unknown {
        let any_dirty = if sources.is_empty() {
            "__naosFull".to_owned()
        } else {
            sources
                .iter()
                .map(|source| dirty_flag_name(source))
                .collect::<Vec<_>>()
                .join(" || ")
        };
        writeln!(code, "    if (!({any_dirty})) return;").map_err(format_error)?;
    }
    Ok(())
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

fn dependencies_argument(dependencies: &ReactiveDependencies) -> String {
    match dependencies {
        ReactiveDependencies::Unknown => "null".to_owned(),
        ReactiveDependencies::Known(sources) => {
            let sources = sources
                .iter()
                .map(|source| format!("\"{}\"", escape_js_string(source)))
                .collect::<Vec<_>>()
                .join(", ");
            format!("[{sources}]")
        }
    }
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

fn is_row_local_key_with_metadata(
    source: &str,
    item_name: &str,
    index_name: &str,
    metadata: Option<&AstMetadata>,
) -> bool {
    if let Some(&local) = metadata.and_then(|meta| {
        meta.row_local_keys.get(&(
            source.to_owned(),
            item_name.to_owned(),
            index_name.to_owned(),
        ))
    }) {
        return local;
    }
    is_row_local_key(source, item_name, index_name)
}

pub(crate) fn is_row_local_key_from_ast(
    expression: &Expression<'_>,
    item_name: &str,
    index_name: &str,
) -> bool {
    let mut visitor = RowLocalKeyVisitor {
        item_name,
        index_name,
        local: true,
    };
    visitor.visit_expression(expression);
    visitor.local
}

/// Whether a list key expression reads only the row's item and index: property
/// access, literals and operators over those two names. Calls (including methods on
/// the item), `new`, tagged templates, `this`, `super`, `import.meta`, functions and
/// assignments make it non-local, as does any other free name.
fn is_row_local_key(source: &str, item_name: &str, index_name: &str) -> bool {
    let allocator = Allocator::default();
    let Ok(expression) = Parser::new(&allocator, source, SourceType::tsx()).parse_expression()
    else {
        return false;
    };
    if !source[expression.span().end as usize..].trim().is_empty() {
        return false;
    }
    is_row_local_key_from_ast(&expression, item_name, index_name)
}

struct RowLocalKeyVisitor<'n> {
    item_name: &'n str,
    index_name: &'n str,
    local: bool,
}

impl<'a> Visit<'a> for RowLocalKeyVisitor<'_> {
    fn visit_identifier_reference(&mut self, identifier: &IdentifierReference<'a>) {
        let name = identifier.name.as_str();
        if name != self.item_name && name != self.index_name {
            self.local = false;
        }
    }
    fn visit_call_expression(&mut self, _: &CallExpression<'a>) {
        self.local = false;
    }
    fn visit_new_expression(&mut self, _: &oxc_ast::ast::NewExpression<'a>) {
        self.local = false;
    }
    fn visit_tagged_template_expression(&mut self, _: &oxc_ast::ast::TaggedTemplateExpression<'a>) {
        self.local = false;
    }
    fn visit_this_expression(&mut self, _: &oxc_ast::ast::ThisExpression) {
        self.local = false;
    }
    fn visit_super(&mut self, _: &oxc_ast::ast::Super) {
        self.local = false;
    }
    fn visit_meta_property(&mut self, _: &oxc_ast::ast::MetaProperty<'a>) {
        self.local = false;
    }
    fn visit_import_expression(&mut self, _: &oxc_ast::ast::ImportExpression<'a>) {
        self.local = false;
    }
    fn visit_arrow_function_expression(&mut self, _: &ArrowFunctionExpression<'a>) {
        self.local = false;
    }
    fn visit_function(&mut self, _: &Function<'a>, _: ScopeFlags) {
        self.local = false;
    }
    fn visit_class(&mut self, _: &oxc_ast::ast::Class<'a>) {
        self.local = false;
    }
    fn visit_assignment_expression(&mut self, _: &oxc_ast::ast::AssignmentExpression<'a>) {
        self.local = false;
    }
    fn visit_update_expression(&mut self, _: &oxc_ast::ast::UpdateExpression<'a>) {
        self.local = false;
    }
    fn visit_await_expression(&mut self, _: &oxc_ast::ast::AwaitExpression<'a>) {
        self.local = false;
    }
    fn visit_yield_expression(&mut self, _: &oxc_ast::ast::YieldExpression<'a>) {
        self.local = false;
    }
    fn visit_jsx_element(&mut self, _: &oxc_ast::ast::JSXElement<'a>) {
        self.local = false;
    }
    fn visit_jsx_fragment(&mut self, _: &oxc_ast::ast::JSXFragment<'a>) {
        self.local = false;
    }
}

fn is_dependency_identifier_char(ch: char) -> bool {
    ch == '_' || ch == '$' || ch.is_ascii_alphanumeric()
}

/// Whether `name` occurs in generated code as a whole identifier token. Property
/// names count too, which at worst passes one binding a method does not need.
fn mentions_identifier(source: &str, name: &str) -> bool {
    source.match_indices(name).any(|(start, _)| {
        let before = source[..start].chars().next_back();
        let after = source[start + name.len()..].chars().next();
        !before.is_some_and(is_dependency_identifier_char)
            && !after.is_some_and(is_dependency_identifier_char)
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
                    // only a closing `</style` is neutralized.
                    write!(
                        template_html,
                        "<style>{}</style>",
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

/// `const {value_variable} = ...;` for a bound attribute value. An enumerated
/// attribute maps `true` and `false` to its keywords first (see
/// [`enumerated_boolean_keywords`]); other values pass through unchanged.
fn attribute_value_declaration(value_variable: &str, name: &str, expression: &str) -> String {
    match enumerated_boolean_keywords(name) {
        Some((on, off)) => format!(
            "const {value_variable}Raw = {expression}; const {value_variable} = {value_variable}Raw === true ? \"{on}\" : {value_variable}Raw === false ? \"{off}\" : {value_variable}Raw;"
        ),
        None => format!("const {value_variable} = {expression};"),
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
    hidden_expression: &str,
    container: ControlContainer,
) -> String {
    if container.is_svg() {
        // SVG elements have no `hidden` attribute; `display: none` alone
        // hides a `<g>` or `<tspan>` and everything inside it.
        return format!(
            "if (({target}.style.display === \"none\") !== ({hidden_expression})) {target}.style.display = ({hidden_expression}) ? \"none\" : \"\";"
        );
    }
    // An inline `display: contents` overrides the browser's default `[hidden]`
    // rule, so keep the semantic state and the effective display in sync.
    // Branches whose visibility did not change are not written again.
    format!(
        "if ({target}.hidden !== ({hidden_expression})) {{ {target}.hidden = {hidden_expression}; {target}.style.display = {target}.hidden ? \"none\" : \"contents\"; }}"
    )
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

    /// Client statements that create the container as `variable`, marked
    /// with `data-naos-control` when `control` is given.
    fn create_lines(self, variable: &str, control: Option<&str>) -> Vec<String> {
        let tag = self.tag_name();
        let mut lines = if self.is_svg() {
            vec![format!(
                "const {variable} = document.createElementNS(\"http://www.w3.org/2000/svg\", \"{tag}\");"
            )]
        } else {
            vec![
                format!("const {variable} = document.createElement(\"{tag}\");"),
                format!("{variable}.style.display = \"contents\";"),
            ]
        };
        if let Some(control) = control {
            lines.push(format!(
                "{variable}.setAttribute(\"data-naos-control\", \"{control}\");"
            ));
        }
        lines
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

fn attr_parse_expression(prop: &PropDefinition) -> String {
    match prop.kind {
        PropKind::String => {
            format!("newValue ?? {}", default_value_for_prop(prop))
        }
        // Presence means true, but `"false"` means false, so HTML can turn
        // off a boolean prop that defaults to `true` (#287).
        PropKind::Boolean => "newValue !== null && newValue !== \"false\"".to_owned(),
        // A missing or blank attribute falls back to the default instead of
        // `Number(null)` and `Number("")`, which are both 0.
        PropKind::Number => {
            let default_value = default_value_for_prop(prop);
            format!(
                "newValue !== null && newValue.trim() !== \"\" && Number.isFinite(Number(newValue)) ? Number(newValue) : {default_value}"
            )
        }
        // Rich props are property-only and never observe attributes.
        PropKind::Rich => "newValue".to_owned(),
    }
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
    /// span and `resolveTemplateHoles` assigns `this.#nodeN`.
    TemplateSpanHole,
}

struct VirtualListSpec {
    field: String,
    config: TemplateListVirtual,
}

struct ElementAncestor {
    tag_name: String,
    field: String,
    static_role: Option<String>,
    has_aria_rowcount: bool,
    header_rows: Option<u32>,
    contains_virtual_list: bool,
}

enum VirtualAriaMode {
    SetPos {
        write_setsize: bool,
        write_posinset: bool,
    },
    TableRow {
        rowcount_target_field: Option<String>,
        header_rows: u32,
        write_rowindex: bool,
    },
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

fn element_has_named_attribute(element: &TemplateElement, name: &str) -> bool {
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

fn is_table_or_grid_container(lower_tag: &str, static_role: Option<&str>) -> bool {
    lower_tag == "table" || matches!(static_role, Some("grid" | "table" | "treegrid"))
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
                } else if tag == "tr"
                    || static_string_attribute(child_el, "role").as_deref() == Some("row")
                {
                    count += 1;
                } else if static_string_attribute(child_el, "role").as_deref() == Some("rowgroup") {
                    for group_child in &child_el.children {
                        match group_child {
                            TemplateChild::Text(text) if text.trim().is_empty() => {}
                            TemplateChild::Element(row)
                                if row.tag_name.eq_ignore_ascii_case("tr")
                                    || static_string_attribute(row, "role").as_deref()
                                        == Some("row") =>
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
    fn store_lines(&self, record: &str, key: &str, next: &str, container: &str) -> Vec<String> {
        let mut lines = vec![format!("if ({}) {{", self.flag)];
        if let Some(local) = &self.local {
            lines.push(format!("  ({local} ??= []).push({record});"));
        }
        lines.push(format!(
            "  if (this.#isDevelopment()) __naosWarnDuplicateKey(this.#{container}, this.localName, {key});"
        ));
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

fn list_dispose_lines(row_template: &ListRowTemplate, stale_record_variable: &str) -> Vec<String> {
    let mut dispose_lines = Vec::new();
    for binding in &row_template.bindings {
        if let Some(keyed) = &binding.keyed {
            dispose_lines.push(format!(
                "__naosUnregisterKeyedBinding(this[__naosKernel], \"{}\", {stale_record_variable}.{}, {stale_record_variable}.{});",
                escape_js_string(&keyed.selector_name),
                keyed.key_property,
                keyed.function_property
            ));
        }
    }
    for binding in &row_template.refs {
        dispose_lines.push(format!("{stale_record_variable}.{}();", binding.property));
    }
    for listener in &row_template.listeners {
        dispose_lines.push(format!(
            "{stale_record_variable}.{}();",
            listener.dispose_property
        ));
    }
    dispose_lines
}

struct ListRowTemplate {
    root_variable: String,
    prototype_lines: Vec<String>,
    walk_lines: Vec<String>,
    record_properties: Vec<String>,
    uses_event_abort_signals: bool,
    bindings: Vec<ListRowBinding>,
    listeners: Vec<ListRowListener>,
    refs: Vec<RowRefBinding>,
}

struct ListRowBuild {
    prefix: String,
    record_variable: String,
    next_index: usize,
    prototype_lines: Vec<String>,
    nodes: Vec<ListRowNode>,
    record_properties: Vec<String>,
    record_targets: BTreeSet<usize>,
    bindings: Vec<ListRowBinding>,
    listeners: Vec<ListRowListener>,
    refs: Vec<RowRefBinding>,
    /// Conditions of the enclosing `<Show>`/`<Switch>` branches in the row.
    guards: Vec<String>,
}

impl ListRowBuild {
    fn guard(&self) -> Option<String> {
        (!self.guards.is_empty()).then(|| self.guards.join(" && "))
    }

    /// Adds a binding that runs only while its enclosing branches are active.
    fn push_binding(
        &mut self,
        write: ListRowWrite,
        cache_property: String,
        keyed: Option<ListRowKeyedBinding>,
    ) {
        let guard = self.guard();
        self.bindings.push(ListRowBinding {
            write,
            cache_property,
            keyed,
            guard,
        });
    }
}

/// One node of a list row prototype, in document order.
struct ListRowNode {
    variable: String,
    children: Vec<usize>,
    /// A `<template>` keeps its children in `.content`.
    content: bool,
    /// The row needs a handle to this node.
    needed: bool,
}

struct RowRefBinding {
    property: String,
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
    key_property: String,
    function_property: String,
}

struct ListRowBinding {
    write: ListRowWrite,
    cache_property: String,
    keyed: Option<ListRowKeyedBinding>,
    /// Inside a `<Show>`/`<Switch>` branch, the condition under which the
    /// binding is evaluated. While it is false the value stays uncached, so
    /// the first update after the branch becomes active writes it.
    guard: Option<String>,
}

impl ListRowBinding {
    /// Writes a new row's value; its prototype holds no dynamic attribute or text.
    fn create_lines(&self, record: &str) -> Vec<String> {
        self.guarded(self.unguarded_create_lines(record))
    }

    /// Re-evaluates a retained row's value and writes it only when it changed.
    fn update_lines(&self, record: &str) -> Vec<String> {
        self.guarded(self.unguarded_update_lines(record))
    }

    fn guarded(&self, lines: Vec<String>) -> Vec<String> {
        let Some(guard) = &self.guard else {
            return lines;
        };
        let mut wrapped = Vec::with_capacity(lines.len() + 2);
        wrapped.push(format!("if ({guard}) {{"));
        wrapped.extend(lines.into_iter().map(|line| format!("  {line}")));
        wrapped.push("}".to_owned());
        wrapped
    }

    fn unguarded_create_lines(&self, record: &str) -> Vec<String> {
        let cache = &self.cache_property;
        match &self.write {
            ListRowWrite::Text { target, value } => vec![
                format!("const {cache} = {value};"),
                format!("{record}.{cache} = {cache};"),
                format!("if ({cache} !== \"\") {record}.{target}.data = {cache};"),
            ],
            ListRowWrite::Attribute {
                target,
                name,
                prop,
                expression,
                remove_false,
                initially_present,
                child_component,
                namespace,
            } => {
                let mut lines = list_row_attribute_value_lines(
                    cache,
                    name,
                    expression,
                    *remove_false,
                    *child_component,
                );
                let element = format!("{record}.{target}");
                let set = set_attribute_statement(&element, name, cache, *namespace);
                lines.push(format!("{record}.{cache} = {cache};"));
                if *child_component {
                    // Written even when absent: `false` still sets the prop of
                    // a Naos child that never had the attribute, which is how
                    // a boolean prop that defaults to `true` gets `false` (#287).
                    lines.push(format!(
                        "__naosSetChildAttr({element}, \"{}\", {cache}{});",
                        escape_js_string(name),
                        child_prop_argument(prop.as_deref())
                    ));
                } else if *initially_present {
                    let remove = remove_attribute_statement(&element, name, *namespace);
                    lines.push(format!("if ({cache} === null) {remove} else {set}"));
                } else {
                    lines.push(format!("if ({cache} !== null) {set}"));
                }
                lines
            }
            ListRowWrite::Statement(line) => vec![line.clone()],
        }
    }

    fn unguarded_update_lines(&self, record: &str) -> Vec<String> {
        let cache = &self.cache_property;
        match &self.write {
            ListRowWrite::Text { target, value } => vec![
                format!("const {cache} = {value};"),
                format!("if ({cache} !== {record}.{cache}) {{"),
                format!("  {record}.{cache} = {cache};"),
                format!("  {record}.{target}.data = {cache};"),
                "}".to_owned(),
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
                let mut lines = list_row_attribute_value_lines(
                    cache,
                    name,
                    expression,
                    *remove_false,
                    *child_component,
                );
                let element = format!("{record}.{target}");
                let write = if *child_component {
                    format!(
                        "  __naosSetChildAttr({element}, \"{}\", {cache}{});",
                        escape_js_string(name),
                        child_prop_argument(prop.as_deref())
                    )
                } else {
                    format!(
                        "  if ({cache} === null) {} else {}",
                        remove_attribute_statement(&element, name, *namespace),
                        set_attribute_statement(&element, name, cache, *namespace)
                    )
                };
                lines.extend([
                    format!("if ({cache} !== {record}.{cache}) {{"),
                    format!("  {record}.{cache} = {cache};"),
                    write,
                    "}".to_owned(),
                ]);
                lines
            }
            ListRowWrite::Statement(line) => vec![line.clone()],
        }
    }
}

/// Normalizes an attribute value the way `setAttr()` writes it: `null` removes.
/// A Naos child also gets `false` itself, which `setChildAttr()` tells apart.
/// An enumerated attribute on a native element writes its keyword for `true`
/// and `false` (see [`enumerated_boolean_keywords`]).
fn list_row_attribute_value_lines(
    cache: &str,
    name: &str,
    expression: &str,
    remove_false: bool,
    child_component: bool,
) -> Vec<String> {
    let keywords = enumerated_boolean_keywords(name).filter(|_| !child_component);
    let value = if let Some((on, off)) = keywords {
        format!(
            "{cache}Raw === true ? \"{on}\" : {cache}Raw === false ? \"{off}\" : {cache}Raw == null ? null : String({cache}Raw)"
        )
    } else if remove_false && child_component {
        // A Naos child tells `false` (set the prop false) from `null` and
        // `undefined` (restore its default), so the cache keeps `false`. It
        // also keeps arrays, objects and functions for rich props (#230), so
        // a new value is written and the same one is not.
        format!("{cache}Raw ?? null")
    } else if remove_false {
        format!("{cache}Raw == null || {cache}Raw === false ? null : String({cache}Raw)")
    } else {
        format!("{cache}Raw == null ? null : String({cache}Raw)")
    };
    vec![
        format!("const {cache}Raw = {};", expression.trim()),
        format!("const {cache} = {value};"),
    ]
}

fn list_row_text_node(
    build: &mut ListRowBuild,
    parent: usize,
    parent_expression: &str,
    value: &str,
) -> usize {
    let variable = format!("{}Text{}", build.prefix, build.next_index);
    build.next_index += 1;
    build.prototype_lines.push(format!(
        "const {variable} = document.createTextNode(\"{}\");",
        escape_js_string(value)
    ));
    build
        .prototype_lines
        .push(format!("{parent_expression}.append({variable});"));
    let node = build.nodes.len();
    build.nodes.push(ListRowNode {
        variable,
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
    control: Option<&str>,
) -> usize {
    let variable = format!("{}Node{}", build.prefix, build.next_index);
    build.next_index += 1;
    build
        .prototype_lines
        .extend(container.create_lines(&variable, control));
    build
        .prototype_lines
        .push(format!("{parent_expression}.append({variable});"));
    let node = build.nodes.len();
    build.nodes.push(ListRowNode {
        variable,
        children: Vec::new(),
        content: false,
        needed: false,
    });
    build.nodes[parent].children.push(node);
    node
}

/// Keeps a handle to a row node on the record, for bindings that update it.
fn list_row_target(build: &mut ListRowBuild, node: usize) {
    build.nodes[node].needed = true;
    if build.record_targets.insert(node) {
        build
            .record_properties
            .push(build.nodes[node].variable.clone());
    }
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

fn setter_parse_expression(prop: &PropDefinition) -> String {
    match prop.kind {
        PropKind::String => "value == null ? \"\" : String(value)".to_owned(),
        PropKind::Boolean => "Boolean(value)".to_owned(),
        PropKind::Number => {
            let default_value = default_value_for_prop(prop);
            format!("Number.isFinite(Number(value)) ? Number(value) : {default_value}")
        }
        // Rich props accept any value uncoerced.
        PropKind::Rich => "value".to_owned(),
    }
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

/// `target.removeAttribute(name);`, or `removeAttributeNS()` with the local
/// name when `namespace` is given.
fn remove_attribute_statement(target: &str, name: &str, namespace: Option<&str>) -> String {
    match namespace {
        Some(namespace) => {
            let local_name = name.split_once(':').map_or(name, |(_, local)| local);
            format!(
                "{target}.removeAttributeNS(\"{namespace}\", \"{}\");",
                escape_js_string(local_name)
            )
        }
        None => format!("{target}.removeAttribute(\"{}\");", escape_js_string(name)),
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
    target_key: &str,
    tag_name: &str,
    name: &str,
    expression: &str,
    namespace: Option<&str>,
) -> String {
    let value_variable = format!("{target_key}_{}_value", identifier_fragment(name));
    if live_checkedness_property(tag_name, name) {
        return format!(
            "const {value_variable} = Boolean({expression}); __naosSetAttr({target}, \"{name}\", {value_variable}); {target}.{name} = {value_variable};"
        );
    }
    if name == "disabled" {
        return format!(
            "const {value_variable} = {expression}; __naosSetAttr({target}, \"disabled\", Boolean({value_variable})); {target}.disabled = Boolean({value_variable});"
        );
    }
    if name.starts_with("aria-") {
        return format!(
            "const {value_variable} = {expression}; __naosSetAttr({target}, \"{name}\", {value_variable}, false);"
        );
    }
    if name == "value" {
        return format!(
            "const {value_variable} = {expression}; __naosSetAttr({target}, \"value\", {value_variable}); {target}.value = {value_variable} == null || {value_variable} === false ? \"\" : String({value_variable});"
        );
    }
    format!(
        "{} {}",
        attribute_value_declaration(&value_variable, name, expression),
        set_attr_call(target, name, &value_variable, "", namespace)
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
    let value_variable = format!("{target_key}_{}_value", identifier_fragment(name));
    let (removed, remove_false) = if name.starts_with("aria-") {
        (format!("{value_variable} == null"), ", false")
    } else {
        (
            format!("{value_variable} == null || {value_variable} === false"),
            "",
        )
    };
    // A namespaced attribute is read by namespace and local name, so an
    // un-namespaced attribute with the same qualified name doesn't match.
    let current = match namespace {
        Some(namespace) => format!(
            "{target}.getAttributeNS(\"{namespace}\", \"{}\")",
            name.split_once(':').map_or(name, |(_, local)| local)
        ),
        None => format!("{target}.getAttribute(\"{name}\")"),
    };
    Some(format!(
        "{} if ({current} !== ({removed} ? null : String({value_variable}))) {}",
        attribute_value_declaration(&value_variable, name, expression),
        set_attr_call(target, name, &value_variable, remove_false, namespace)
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
        if property.computed || property.method || property.kind != PropertyKind::Init {
            return None;
        }
        let key = match &property.key {
            PropertyKey::StaticIdentifier(identifier) => identifier.name.as_str(),
            PropertyKey::StringLiteral(value) => value.value.as_str(),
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

fn has_spread_attribute(element: &TemplateElement) -> bool {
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
    let span = arrow.body.span;
    let body = &callback[span.start as usize..span.end as usize];
    body.strip_prefix('{')
        .and_then(|body| body.strip_suffix('}'))
        .unwrap_or(body)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct HandlerMeta {
    pub(crate) takes_signal: bool,
    pub(crate) call_shape: HandlerCallShape,
}

pub(crate) fn handler_meta_from_ast(expression: &Expression<'_>) -> HandlerMeta {
    HandlerMeta {
        takes_signal: handler_takes_signal_from_ast(expression),
        call_shape: handler_call_shape_from_ast(expression),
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
        assert!(code.contains("__naosConnect(this[__naosKernel]);"));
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
