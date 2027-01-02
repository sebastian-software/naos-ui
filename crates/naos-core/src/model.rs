use serde::{Deserialize, Serialize};

/// Package identity used to derive stable Custom Element names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PackageContext {
    /// Package name read from the owning `package.json`.
    pub name: String,
    /// Optional package version read from the owning `package.json`.
    pub version: Option<String>,
    /// Validated package-specific Custom Element prefix.
    pub tag_prefix: String,
}

/// Statically analyzed component module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentModule {
    /// Package identity that owns this component.
    pub package: PackageContext,
    /// Package-stable Custom Element tag name, for example `acme-counter`.
    pub tag_name: String,
    /// JavaScript class name derived from the tag name.
    pub class_name: String,
    /// Public authoring export name, when the source used function component syntax.
    pub export_name: Option<String>,
    /// Component options captured from the component declaration.
    pub options: ComponentOptions,
    /// Component imports that should be preserved for nested Custom Element registration.
    pub component_imports: Vec<ComponentImport>,
    /// Runtime imports preserved for helper functions used in generated code.
    pub runtime_imports: Vec<RuntimeImport>,
    /// Module-scope statements outside the component, such as helpers and
    /// shared constants, preserved as module code.
    pub module_statements: Vec<ModuleStatement>,
    /// Inline CSS imports referenced by component styles.
    pub style_imports: Vec<StyleImport>,
    /// Public props declared through function parameters.
    pub props: Vec<PropDefinition>,
    /// Internal state declarations.
    pub states: Vec<StateDefinition>,
    /// Form-associated custom element declaration.
    pub form_controls: Vec<FormControlDefinition>,
    /// Pure derived value declarations.
    pub computed: Vec<ComputedDefinition>,
    /// Compiler-recognized keyed boolean selector declarations.
    pub keyed_selectors: Vec<KeyedSelectorDefinition>,
    /// Lifecycle side effect declarations.
    pub effects: Vec<EffectDefinition>,
    /// Dev-only reactive tracing declarations.
    pub inspects: Vec<InspectDefinition>,
    /// Connected lifecycle callbacks.
    pub connected_callbacks: Vec<LifecycleCallbackDefinition>,
    /// Disconnected lifecycle callbacks.
    pub disconnected_callbacks: Vec<LifecycleCallbackDefinition>,
    /// Whether the component body references `host()`.
    pub uses_host_helpers: bool,
    /// Local binding name of the `clx` class helper imported from `@naos-ui/core`.
    pub clx_local: Option<String>,
    /// Custom event declarations.
    pub events: Vec<EventDefinition>,
    /// Structured JSX template returned by the component callback.
    pub template: TemplateElement,
}

/// Owned JSX element lowered from the OXC syntax tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TemplateElement {
    /// Element or component tag name.
    pub tag_name: String,
    /// Source span of the authored JSX element, when known.
    pub span: Option<DiagnosticSpan>,
    /// Authored attributes in source order.
    pub attributes: Vec<TemplateAttribute>,
    /// Authored child nodes in source order.
    pub children: Vec<TemplateChild>,
}

/// Owned JSX attribute lowered from the OXC syntax tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateAttribute {
    /// A named JSX attribute.
    Named {
        /// Attribute name.
        name: String,
        /// Attribute value.
        value: AttributeValue,
    },
    /// A JSX spread attribute expression.
    Spread {
        /// Authored spread expression source.
        expression: String,
    },
}

/// Owned JSX attribute value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum AttributeValue {
    /// A static string value.
    Static(String),
    /// A dynamic expression value.
    Expression(String),
    /// A JSX event handler lowered into compiler-owned listener semantics.
    EventHandler(TemplateEventHandler),
    /// A nested JSX element attribute value.
    Element(TemplateElement),
    /// A boolean JSX attribute without an explicit value.
    Boolean,
}

/// Structured event handler captured from a JSX event attribute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TemplateEventHandler {
    /// Authored handler expression, without the optional `on()` wrapper.
    pub handler_expression: String,
    /// Authored `AddEventListenerOptions` expression, when supplied through `on()`.
    pub options_expression: Option<String>,
}

/// Owned JSX child node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateChild {
    /// A nested JSX element.
    Element(TemplateElement),
    /// A dynamic keyed list lowered from `.map()`, `<For>`, or `<Index>`.
    List(TemplateList),
    /// A dynamic JSX expression.
    Expression(String),
    /// A JSX text node.
    Text(String),
}

/// Owned dynamic-list renderer lowered from the OXC syntax tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TemplateList {
    /// Authored collection expression.
    pub each_expression: String,
    /// Source span of the authored list expression, when known.
    pub span: Option<DiagnosticSpan>,
    /// Callback item parameter name.
    pub item_name: String,
    /// Callback index parameter name.
    pub index_name: String,
    /// Reconciliation strategy and its required data.
    pub kind: TemplateListKind,
    /// Optional list motion behavior.
    pub motion: Option<TemplateListMotion>,
    /// Optional list virtualization configuration.
    #[serde(default)]
    pub r#virtual: Option<Box<TemplateListVirtual>>,
    /// Optional bounded row retention cap lowered from `<For keepAlive>`.
    #[serde(default)]
    pub keep_alive: Option<u32>,
    /// Structured JSX row template.
    pub template: TemplateElement,
}

/// Reconciliation strategy for a dynamic list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListKind {
    /// Items retain identity through an authored root `key` attribute.
    ItemKeyed {
        /// Required key value for every item-keyed renderer.
        key: TemplateListKey,
    },
    /// Rows retain identity by collection index.
    IndexKeyed,
}

/// Authored key value for an item-keyed list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListKey {
    /// Dynamic key expression.
    Expression(String),
    /// Static key value.
    Static(String),
}

/// Supported motion behavior for dynamic lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListMotion {
    /// Animate retained rows from their previous to their next position.
    Flip,
}

/// A number passed to `<For virtual={{ ... }}>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualNumber {
    /// JS number literal the compiler has checked.
    Literal(String),
    /// JS expression over module-level `const` bindings and imports. Only
    /// development builds can check its value.
    Constant(String),
}

impl TemplateListVirtualNumber {
    /// JS source of the number.
    #[must_use]
    pub fn source(&self) -> &str {
        match self {
            Self::Literal(source) | Self::Constant(source) => source,
        }
    }
}

/// Layout strategy for a virtualized `<For>` list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualLayout {
    /// Fixed uniform size per item in pixels, along the scroll axis.
    Fixed(TemplateListVirtualNumber),
    /// Dynamically measured sizes with an initial pixel estimate.
    Measured(TemplateListVirtualNumber),
}

/// Scrollport resolution mode for a virtualized `<For>` list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualScroller {
    /// Nearest scrolling ancestor in the composed tree.
    Parent,
    /// The list container element itself.
    SelfContainer,
    /// Document viewport (`windowDriver`).
    Window,
}

/// Direction a virtualized `<For>` list lays out its rows and scrolls in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualAxis {
    /// Rows below each other (default).
    Vertical,
    /// Items side by side (`scaledContainerDriver` with `axis: "horizontal"`).
    Horizontal,
}

/// Scroll anchor edge for a virtualized `<For>` list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualAnchor {
    /// Keep viewport anchored to the top / start (default).
    Start,
    /// Keep viewport pinned to the bottom / end (chat and streaming feeds).
    End,
}

/// Scaled-scrolling opt-in for a virtualized `<For>` list exceeding browser height caps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TemplateListVirtualScaled {
    /// Use the default max DOM scroll size (`10_000_000` px).
    Default,
    /// Use an explicit max DOM scroll size in pixels.
    MaxSize(TemplateListVirtualNumber),
}

/// Static configuration lowered from `<For virtual={...}>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TemplateListVirtual {
    /// Fixed or measured layout selection.
    pub layout: TemplateListVirtualLayout,
    /// Optional trailing overscan count in rows.
    pub overscan: Option<TemplateListVirtualNumber>,
    /// Direction the list scrolls in.
    pub axis: TemplateListVirtualAxis,
    /// Scrollport resolution mode.
    pub scroller: TemplateListVirtualScroller,
    /// Scroll anchor edge (`start` or `end`).
    pub anchor: TemplateListVirtualAnchor,
    /// Optional explicit header row count for table/grid ARIA offsets.
    pub header_rows: Option<TemplateListVirtualNumber>,
    /// Optional scaled scrolling opt-in (`scaledContainerDriver`).
    pub scaled: Option<TemplateListVirtualScaled>,
    /// Optional callback expression notified after flushes when `(start, end, count)` changes.
    pub on_range_change: Option<String>,
    /// Optional setup variable or arrow function that receives the list handle.
    pub r#ref: Option<String>,
}

/// Imported component used as a PascalCase JSX element.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentImport {
    /// Imported export name from the source module.
    pub imported_name: String,
    /// Local binding name used in the current module.
    pub local_name: String,
    /// Import source specifier.
    pub source: String,
}

/// Runtime import that should be preserved in generated output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeImport {
    /// Raw import declaration source.
    pub source: String,
}

/// Module-scope statement preserved verbatim in generated output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModuleStatement {
    /// Raw statement source.
    pub source: String,
}

/// Imported `?inline` style text binding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StyleImport {
    /// Local binding name used in `ComponentOptions.styles`.
    pub local_name: String,
    /// Import source specifier.
    pub source: String,
}

/// Which primitive props reflect JS updates back to DOM host attributes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum PropReflection {
    /// Do not reflect any props automatically (default).
    #[default]
    None,
    /// Reflect all primitive props (`reflect: true`).
    All,
    /// Reflect only the named primitive props (`reflect: ["active", "label"]`).
    Props(Vec<String>),
}

/// Component-level compile options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentOptions {
    /// Whether the generated component should attach a shadow root.
    pub shadow: bool,
    /// Whether focus entering the shadow root is delegated to a focusable descendant.
    #[serde(default)]
    pub delegates_focus: bool,
    /// Whether the generated module should call `customElements.define()`.
    pub define: bool,
    /// Primitive props whose JS updates reflect back to DOM host attributes.
    #[serde(default)]
    pub reflect: PropReflection,
    /// Style source expressions injected into the shadow root.
    pub styles: Vec<String>,
}

impl Default for ComponentOptions {
    fn default() -> Self {
        Self {
            shadow: true,
            delegates_focus: false,
            define: true,
            reflect: PropReflection::None,
            styles: Vec::new(),
        }
    }
}

/// Supported prop conversion kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PropKind {
    /// String-valued prop.
    String,
    /// Boolean-valued prop.
    Boolean,
    /// Number-valued prop.
    Number,
    /// Rich property-only prop without attribute reflection.
    Rich,
}

/// How a prop is exposed inside the authored template.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PropAccess {
    /// Function component parameters expose plain local values.
    Value,
}

/// Public prop declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropDefinition {
    /// Local variable name used in the component callback.
    pub local_name: String,
    /// Public prop name.
    pub prop_name: String,
    /// Observed HTML attribute name.
    pub attribute_name: String,
    /// Attribute conversion kind.
    pub kind: PropKind,
    /// Whether JS updates to this prop reflect back to the host DOM attribute.
    #[serde(default)]
    pub reflect: bool,
    /// Source text for the default value.
    pub default_value: String,
    /// Whether the authored template reads this prop as a value or accessor.
    pub access: PropAccess,
}

/// Internal state declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StateDefinition {
    /// Local variable name used in the component callback.
    pub local_name: String,
    /// Source text for the initial value.
    pub initial_value: String,
    /// Authoring function used for this reactive value.
    pub kind: StateKind,
}

/// Native live/default property pair managed by a form control.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum FormValueModel {
    /// String value and defaultValue.
    Value,
    /// Boolean checked and defaultChecked.
    Checked,
}

impl FormValueModel {
    pub(crate) fn properties(self) -> (&'static str, &'static str) {
        match self {
            Self::Value => ("value", "defaultValue"),
            Self::Checked => ("checked", "defaultChecked"),
        }
    }
}

impl ComponentModule {
    /// Local name of the prop that a disabled `<fieldset>` turns on.
    pub(crate) fn form_disabled_prop(&self) -> Option<&str> {
        self.form_controls.first()?.disabled_expression.as_deref()
    }
}

/// Form-associated custom element declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FormControlDefinition {
    /// Local variable name used in the component callback.
    pub local_name: String,
    /// Optional current/default field properties, independent of the submitted value.
    pub model: Option<FormValueModel>,
    /// Expression passed to `ElementInternals.setFormValue()`.
    pub value_expression: String,
    /// Optional restoration state supplied as the second setFormValue argument.
    pub state_expression: Option<String>,
    /// Optional browser state restoration callback.
    pub restore_callback: Option<String>,
    /// Optional native constraint-validation callback.
    pub validate_callback: Option<String>,
    /// Runs after component constraints and the custom message have been applied.
    pub after_validate_callback: Option<String>,
    /// Optional reset callback.
    pub reset_callback: Option<String>,
    /// Optional prop/local expression used for disabled reflection.
    pub disabled_expression: Option<String>,
}

/// Local reactive authoring declaration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum StateKind {
    /// Public `state()` declaration.
    State,
}

/// Pure derived value declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComputedDefinition {
    /// Local variable name used in the component callback.
    pub local_name: String,
    /// Source text for the derived value expression.
    pub expression: String,
}

/// Local keyed selector helper that compares a state value with a key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyedSelectorDefinition {
    /// Local selector helper name, for example `isSelected`.
    pub local_name: String,
    /// State accessor that drives the selector.
    pub source_name: String,
    /// Key parameter name accepted by the selector helper.
    pub parameter_name: String,
}

/// Lifecycle side effect declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectDefinition {
    /// Authored arrow function source passed to `effect()`, verbatim.
    pub callback: String,
}

/// Dev-only reactive tracing declaration (`inspect(...)`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InspectDefinition {
    /// Source text of the traced value expressions, comma separated.
    pub arguments: String,
}

/// Custom element lifecycle callback declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LifecycleCallbackDefinition {
    /// Authored arrow function source passed to `onConnected()` or
    /// `onDisconnected()`, verbatim.
    pub callback: String,
}

/// Custom event declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventDefinition {
    /// Local variable name used in the component callback.
    pub local_name: String,
    /// Custom event name.
    pub event_name: String,
    /// TypeScript detail type source, when provided.
    pub detail_type: Option<String>,
    /// Dispatch flags from the `event()` options literal. `None` keeps the
    /// runtime default (bubbling, composed, not cancelable).
    #[serde(default)]
    pub options: EventDispatchOptions,
}

/// Static dispatch flags passed to `event(name, options)`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventDispatchOptions {
    /// `bubbles` flag, when given.
    pub bubbles: Option<bool>,
    /// `cancelable` flag, when given.
    pub cancelable: Option<bool>,
    /// `composed` flag, when given.
    pub composed: Option<bool>,
}

/// Compiler diagnostic severity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    /// Informational diagnostic.
    Info,
    /// Warning diagnostic.
    Warning,
    /// Error diagnostic.
    Error,
}

/// UTF-8 byte span in the original source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticSpan {
    /// Inclusive UTF-8 byte offset.
    pub start: usize,
    /// Exclusive UTF-8 byte offset.
    pub end: usize,
}

/// One-based line/column source location resolved from a diagnostic span.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticLocation {
    /// One-based start line.
    pub start_line: usize,
    /// One-based start column, counted in Unicode scalar values.
    pub start_column: usize,
    /// One-based end line.
    pub end_line: usize,
    /// One-based end column, counted in Unicode scalar values.
    pub end_column: usize,
}

/// Structured compiler diagnostic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompilerDiagnostic {
    /// Stable diagnostic code.
    pub code: String,
    /// Diagnostic severity.
    pub severity: DiagnosticSeverity,
    /// Human-readable message.
    pub message: String,
    /// Source filename.
    pub filename: String,
    /// Optional UTF-8 source span.
    pub span: Option<DiagnosticSpan>,
    /// Optional line/column location resolved from `span`.
    pub loc: Option<DiagnosticLocation>,
    /// Optional remediation hint.
    pub hint: Option<String>,
    /// Stable documentation URL for this diagnostic code.
    #[serde(rename = "docsUrl", default)]
    pub docs_url: Option<String>,
}

/// Source map returned by the native compiler transform.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceMap {
    /// Source map version.
    pub version: u8,
    /// Generated output filename.
    pub file: String,
    /// Original source filenames.
    pub sources: Vec<String>,
    /// Original source text.
    pub sources_content: Vec<String>,
    /// Symbol names referenced by mappings.
    pub names: Vec<String>,
    /// Source map v3 VLQ mappings.
    pub mappings: String,
}

/// Compilation mode controlling dev-only checks, tracing, and warnings.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CompileMode {
    /// Emit direct development paths without runtime environment checks.
    Development,
    /// Omit dev-only checks, `inspect()` logs, and duplicate-key warnings.
    Production,
    /// Emit a bundler-foldable environment check so downstream bundlers can
    /// tree-shake dev branches in production builds while remaining safe
    /// when `import.meta.env` is undefined.
    #[default]
    Auto,
}

/// Request options for transforming a component module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransformRequest {
    /// Original TypeScript/TSX source.
    pub source: String,
    /// Filename used for parser source-type detection and diagnostics.
    pub filename: String,
    /// Package identity that owns this component.
    pub package: PackageContext,
    /// Optional DOM construction backend (`"auto"`, `"imperative"`, or `"template"`).
    #[serde(default)]
    pub dom_backend: Option<String>,
    /// Whether to emit a line-level source map (`true` when omitted).
    #[serde(default)]
    pub sourcemap: Option<bool>,
    /// Optional compilation mode (`"development"`, `"production"`, or `"auto"`).
    #[serde(default)]
    pub mode: Option<CompileMode>,
}

/// Result of transforming a source module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransformResult {
    /// Generated JavaScript module source.
    pub code: String,
    /// Source map generated by the Rust compiler.
    pub map: Option<SourceMap>,
    /// Whether the generated code differs from the input module source.
    pub has_changed: bool,
    /// `?inline` style imports the compiler saw in the module.
    pub style_imports: Vec<StyleImport>,
    /// Custom element tag name derived from the package and component names.
    pub tag_name: String,
    /// JavaScript class name generated for the component.
    pub class_name: String,
    /// Public authoring export name, when the source used function syntax.
    pub export_name: Option<String>,
    /// Whether the component renders into a shadow root.
    pub shadow: bool,
    /// Whether the module registers the element itself; `false` with the
    /// component option `define: false`.
    pub define: bool,
    /// Whether the component declares a native form control.
    pub form_associated: bool,
    /// Optional native live/default property model.
    pub form_model: Option<String>,
    /// Public prop declarations for typed-element emission.
    pub props: Vec<PropDefinition>,
    /// Typed event declarations for typed-element emission.
    pub events: Vec<EventDefinition>,
    /// Package identity that owns this component.
    pub package: PackageContext,
}

/// Result of prerendering a component as Declarative Shadow DOM HTML.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeclarativeShadowDomRenderResult {
    /// Package identity that owns this component.
    pub package: PackageContext,
    /// Package-stable Custom Element tag name, for example `acme-counter`.
    pub tag_name: String,
    /// JavaScript class name generated for the component.
    pub class_name: String,
    /// Public authoring export name, when the source used function syntax.
    pub export_name: Option<String>,
    /// Full host HTML containing the declarative shadow template when enabled.
    pub html: String,
    /// The serialized `<template shadowrootmode="open">` fragment, if emitted.
    pub template_html: String,
    /// Whether the component renders into a shadow root.
    pub shadow: bool,
    /// Whether this result used Declarative Shadow DOM output.
    pub uses_declarative_shadow_dom: bool,
}
