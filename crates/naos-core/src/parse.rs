use crate::ast::{
    AnalysisMode, AstComponentSemantics, AstMetadata, AstModuleFacts, analyze_module,
    form_disabled_error,
};
use crate::dom_members::{self, html_element_member_kinds};
use crate::error::{
    CompilerError, CompilerResult, DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED,
    DIAGNOSTIC_CODE_INVALID_REFLECT_PROP, DIAGNOSTIC_CODE_PROP_NAME_CONFLICT,
    DIAGNOSTIC_CODE_PROP_TYPE_MISMATCH, DIAGNOSTIC_HINT_FUNCTION_COMPONENT,
    DIAGNOSTIC_HINT_PROP_NAME_CONFLICT, DIAGNOSTIC_HINT_PROP_TYPES, DIAGNOSTIC_HINT_REFLECT_PROP,
    unsupported_with_code, unsupported_with_code_and_span,
};
use crate::model::{
    ComponentImport, ComponentModule, ComponentOptions, DiagnosticSpan, ModuleStatement,
    PackageContext, PropAccess, PropDefinition, PropKind, PropReflection, RuntimeImport,
    StyleImport,
};
use crate::naming::{custom_element_tag_for_component, kebab_case_identifier};
use crate::props::{AstFunctionProp, PropAnnotation};

/// Component module bundled with single-parse AST-derived metadata used
/// internally by code generation, DSD prerendering, and source maps.
pub(crate) struct AnalyzedComponentModule {
    pub(crate) module: ComponentModule,
    pub(crate) metadata: AstMetadata,
}

/// Analyzes a TSX module containing an Naos component definition.
///
/// # Errors
///
/// Returns [`CompilerError`] when the source does not parse as TSX or when no
/// supported PascalCase function component can be found.
pub fn analyze_component_module(
    source: &str,
    filename: &str,
    package: &PackageContext,
) -> CompilerResult<ComponentModule> {
    analyze_component_module_with_metadata(source, filename, package, AnalysisMode::ModuleOnly)
        .map(|analyzed| analyzed.module)
}

pub(crate) fn analyze_component_module_with_metadata(
    source: &str,
    filename: &str,
    package: &PackageContext,
    mode: AnalysisMode,
) -> CompilerResult<AnalyzedComponentModule> {
    let ast_facts = analyze_module(source, filename, mode)?;

    let component_imports = ast_facts.component_imports.clone();
    let runtime_imports = ast_facts.runtime_imports.clone();
    let module_statements = ast_facts.module_statements.clone();
    let style_imports = ast_facts.style_imports.clone();
    let component_options = ast_facts.component_options.clone();
    let reflect_entry_spans = ast_facts.reflect_entry_spans.clone();
    let clx_local = ast_facts.clx_local.clone();
    if let Some(function_component) = capture_function_component(&ast_facts)? {
        let module = analyze_function_component(
            function_component,
            component_imports,
            runtime_imports,
            module_statements,
            style_imports,
            component_options,
            &reflect_entry_spans,
            clx_local,
            package,
        )?;
        return Ok(AnalyzedComponentModule {
            module,
            metadata: ast_facts.metadata,
        });
    }

    Err(CompilerError::ComponentNotFound {
        filename: filename.to_owned(),
    })
}

struct FunctionComponent {
    name: String,
    name_span: DiagnosticSpan,
    props: Vec<AstFunctionProp>,
    semantics: AstComponentSemantics,
}

#[allow(clippy::too_many_arguments)]
fn analyze_function_component(
    function_component: FunctionComponent,
    component_imports: Vec<ComponentImport>,
    runtime_imports: Vec<RuntimeImport>,
    module_statements: Vec<ModuleStatement>,
    style_imports: Vec<StyleImport>,
    component_options: ComponentOptions,
    reflect_entry_spans: &[(String, DiagnosticSpan)],
    clx_local: Option<String>,
    package: &PackageContext,
) -> CompilerResult<ComponentModule> {
    let tag_name = custom_element_tag_for_component(&function_component.name, package)
        .map_err(|error| error.with_default_span(function_component.name_span))?;
    let class_name = format!("{}Element", function_component.name);
    let mut props = function_component
        .props
        .iter()
        .map(prop_definition)
        .collect::<CompilerResult<Vec<_>>>()?;
    validate_and_apply_reflection(&mut props, &component_options.reflect, reflect_entry_spans)?;
    if let Some(form) = function_component.semantics.form_controls.first()
        && let Some(prop) = function_component.props.iter().find(|prop| {
            matches!(
                prop.prop_name.as_str(),
                "form"
                    | "labels"
                    | "validity"
                    | "validationMessage"
                    | "willValidate"
                    | "checkValidity"
                    | "reportValidity"
                    | "setCustomValidity"
            ) || form.model.is_some_and(|model| {
                let (live, default) = model.properties();
                prop.prop_name == live || prop.prop_name == default
            })
        })
    {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_PROP_NAME_CONFLICT,
            format!(
                "Prop `{}` conflicts with the native formControl() API.",
                prop.prop_name
            ),
            DIAGNOSTIC_HINT_PROP_NAME_CONFLICT,
            prop.span,
        ));
    }
    if let (Some(disabled), Some(span)) = (
        function_component
            .semantics
            .form_controls
            .first()
            .and_then(|form| form.disabled_expression.as_deref()),
        function_component.semantics.form_disabled_span,
    ) && !props
        .iter()
        .zip(&function_component.props)
        .any(|(prop, source)| prop.local_name == disabled && may_be_boolean(prop, source))
    {
        return Err(form_disabled_error(span));
    }
    Ok(ComponentModule {
        package: package.clone(),
        class_name,
        tag_name,
        export_name: Some(function_component.name),
        options: component_options,
        component_imports,
        runtime_imports,
        module_statements,
        style_imports,
        props,
        states: function_component.semantics.states,
        form_controls: function_component.semantics.form_controls,
        computed: function_component.semantics.computed,
        keyed_selectors: function_component.semantics.keyed_selectors,
        effects: function_component.semantics.effects,
        inspects: function_component.semantics.inspects,
        connected_callbacks: function_component.semantics.connected_callbacks,
        disconnected_callbacks: function_component.semantics.disconnected_callbacks,
        uses_host_helpers: function_component.semantics.uses_host_helpers,
        clx_local,
        events: function_component.semantics.events,
        template: function_component.semantics.template.ok_or_else(|| {
            unsupported_with_code(
                DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED,
                "Function components must return a TSX template.",
                DIAGNOSTIC_HINT_FUNCTION_COMPONENT,
            )
        })?,
    })
}

/// Whether nothing the compiler knows about a prop rules out a boolean. The
/// type of a rich prop is unknown when it uses an alias or an import, so
/// TypeScript checks that one.
const fn may_be_boolean(prop: &PropDefinition, source: &AstFunctionProp) -> bool {
    match prop.kind {
        PropKind::Boolean => true,
        PropKind::Rich => matches!(source.default_kind, None | Some(PropKind::Boolean)),
        PropKind::String | PropKind::Number => false,
    }
}

fn capture_function_component(
    ast_facts: &AstModuleFacts,
) -> CompilerResult<Option<FunctionComponent>> {
    if let Some(component) = ast_facts.function_components.first() {
        return Ok(Some(FunctionComponent {
            name: component.name.clone(),
            name_span: component.name_span,
            props: component.props.clone(),
            semantics: component.semantics.clone(),
        }));
    }

    Ok(None)
}

/// Resolves a lowered prop into its public definition: the prop kind comes
/// from the TypeScript annotation, then from a primitive literal default.
/// Anything the compiler cannot type statically, such as an array or function
/// default or a member of an imported props type, stays a rich
/// property-only prop instead of being coerced to a string.
fn prop_definition(prop: &AstFunctionProp) -> CompilerResult<PropDefinition> {
    let annotated_kind = match prop.annotation {
        PropAnnotation::Member(kind) => kind,
        PropAnnotation::Absent | PropAnnotation::Unresolved => None,
    };
    let kind = annotated_kind.or(prop.default_kind).unwrap_or(
        match (&prop.default_value, prop.annotation) {
            (None, PropAnnotation::Absent | PropAnnotation::Member(None)) => PropKind::String,
            _ => PropKind::Rich,
        },
    );

    if let (Some(annotation_kind), Some(default_kind), Some(default_value)) =
        (annotated_kind, prop.default_kind, &prop.default_value)
        && annotation_kind != PropKind::Rich
        && annotation_kind != default_kind
    {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_PROP_TYPE_MISMATCH,
            format!(
                "Prop `{}` declares a {} type but its default literal {default_value} is a {} value.",
                prop.prop_name,
                kind_label(annotation_kind),
                kind_label(default_kind)
            ),
            DIAGNOSTIC_HINT_PROP_TYPES,
            prop.span,
        ));
    }

    check_html_element_member(prop, kind)?;

    Ok(PropDefinition {
        local_name: prop.local_name.clone(),
        prop_name: prop.prop_name.clone(),
        attribute_name: kebab_case_identifier(&prop.prop_name),
        kind,
        reflect: false,
        default_value: prop
            .default_value
            .clone()
            .unwrap_or_else(|| default_for_kind(kind)),
        access: PropAccess::Value,
    })
}

fn validate_and_apply_reflection(
    props: &mut [PropDefinition],
    reflection: &PropReflection,
    reflect_entry_spans: &[(String, DiagnosticSpan)],
) -> CompilerResult<()> {
    for (name, span) in reflect_entry_spans {
        let Some(prop) = props.iter().find(|prop| prop.prop_name == *name) else {
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
                format!("Component option `reflect` references unknown prop `{name}`."),
                DIAGNOSTIC_HINT_REFLECT_PROP,
                *span,
            ));
        };
        if prop.kind == PropKind::Rich {
            return Err(unsupported_with_code_and_span(
                DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
                format!(
                    "Component option `reflect` cannot include rich prop `{name}`; only string, boolean, and number props can reflect to HTML attributes."
                ),
                DIAGNOSTIC_HINT_REFLECT_PROP,
                *span,
            ));
        }
    }

    for prop in props {
        prop.reflect = match reflection {
            PropReflection::None => false,
            PropReflection::All => prop.kind != PropKind::Rich,
            PropReflection::Props(names) => {
                prop.kind != PropKind::Rich && names.iter().any(|name| name == &prop.prop_name)
            }
        };
    }

    Ok(())
}

/// The generated element class exposes each prop as a property, so a prop
/// named like an `HTMLElement` member replaces that member. Only kinds the
/// member's DOM type already accepts keep the element a valid `HTMLElement`.
fn check_html_element_member(prop: &AstFunctionProp, kind: PropKind) -> CompilerResult<()> {
    let prop_name = prop.prop_name.as_str();
    if is_element_class_member(prop_name) {
        return Err(unsupported_with_code_and_span(
            DIAGNOSTIC_CODE_PROP_NAME_CONFLICT,
            format!(
                "Prop `{prop_name}` would replace the custom element's own `{prop_name}`, which the browser calls to run the element."
            ),
            DIAGNOSTIC_HINT_PROP_NAME_CONFLICT,
            prop.span,
        ));
    }
    let Some(accepted) = html_element_member_kinds(prop_name) else {
        return Ok(());
    };
    let kind_bit = match kind {
        PropKind::Boolean => dom_members::BOOLEAN,
        PropKind::Number => dom_members::NUMBER,
        PropKind::String => dom_members::STRING,
        PropKind::Rich => dom_members::NONE,
    };
    if kind_bit != dom_members::NONE && accepted & kind_bit != 0 {
        return Ok(());
    }
    let message = if accepted == dom_members::NONE {
        format!(
            "Prop `{prop_name}` would replace HTMLElement's own `{prop_name}` member, which a custom element must keep."
        )
    } else {
        let typed_as = match kind {
            PropKind::Rich => "a non-primitive type".to_owned(),
            _ => format!("type {}", kind_label(kind)),
        };
        format!(
            "Prop `{prop_name}` has {typed_as}, but HTMLElement's own `{prop_name}` property doesn't accept that type."
        )
    };
    Err(unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_PROP_NAME_CONFLICT,
        message,
        DIAGNOSTIC_HINT_PROP_NAME_CONFLICT,
        prop.span,
    ))
}

/// Members of the generated element class that are not `HTMLElement`
/// members: its constructor and the custom element reactions the browser
/// looks up on the prototype. A prop accessor installed under one of these
/// names would replace it.
fn is_element_class_member(name: &str) -> bool {
    matches!(
        name,
        "constructor"
            | "connectedCallback"
            | "disconnectedCallback"
            | "adoptedCallback"
            | "attributeChangedCallback"
            | "connectedMoveCallback"
            | "formAssociatedCallback"
            | "formResetCallback"
            | "formDisabledCallback"
            | "formStateRestoreCallback"
    )
}

fn kind_label(kind: PropKind) -> &'static str {
    match kind {
        PropKind::String => "string",
        PropKind::Boolean => "boolean",
        PropKind::Number => "number",
        PropKind::Rich => "rich",
    }
}

fn default_for_kind(kind: PropKind) -> String {
    match kind {
        PropKind::String => "\"\"".to_owned(),
        PropKind::Boolean => "false".to_owned(),
        PropKind::Number => "0".to_owned(),
        PropKind::Rich => "undefined".to_owned(),
    }
}
