use thiserror::Error;

use crate::model::{CompilerDiagnostic, DiagnosticLocation, DiagnosticSeverity, DiagnosticSpan};

pub(crate) const DIAGNOSTIC_HINT_AUTHORING_LIMITATIONS: &str =
    "Rewrite this with one of the TSX patterns listed in docs/compiler-limitations.md.";
pub(crate) const DIAGNOSTIC_HINT_COMPUTED_CALLBACK: &str = "Pass a synchronous arrow with no parameters and an expression body, for example `computed(() => count() * 2)`.";
pub(crate) const DIAGNOSTIC_HINT_EFFECT_CALLBACK: &str =
    "Pass an arrow function with no parameters, for example `effect(() => { ... })`.";
pub(crate) const DIAGNOSTIC_HINT_LIFECYCLE_CALLBACK: &str =
    "Pass an arrow function, for example `onConnected(() => { ... })`.";
pub(crate) const DIAGNOSTIC_HINT_FACTORY_RESULT: &str =
    "Wrap the call in state(), for example `const value = state(createValue())`.";
pub(crate) const DIAGNOSTIC_HINT_SINGLE_ROOT: &str =
    "Wrap the returned markup in a single root element, for example `return (<div>...</div>)`.";
pub(crate) const DIAGNOSTIC_HINT_NESTING_DEPTH: &str =
    "Split deeply nested markup or expressions into smaller components or helper values.";
pub(crate) const DIAGNOSTIC_HINT_COMPONENT_OPTIONS: &str = "Use `export const options = { styles: [...] } satisfies ComponentOptions` with static `styles`, `define`, `delegatesFocus`, and `reflect` values.";
pub(crate) const DIAGNOSTIC_HINT_DSD_INPUTS: &str =
    "Pass JSON objects for DSD props and inline styles.";
pub(crate) const DIAGNOSTIC_HINT_FUNCTION_COMPONENT: &str =
    "Export a PascalCase instance setup function with a single JSX return value.";
pub(crate) const DIAGNOSTIC_HINT_FUNCTION_PROPS: &str =
    "Declare explicit destructured props with defaults.";
pub(crate) const DIAGNOSTIC_HINT_INSTANCE_SETUP: &str =
    "Return a single JSX template from the component setup function.";
pub(crate) const DIAGNOSTIC_HINT_LISTS: &str =
    "Use a keyed .map() expression or <For> child that returns one JSX element.";
pub(crate) const DIAGNOSTIC_HINT_VIRTUAL_NUMBER: &str = "Put the number in a module-level `const` or import it, for example `const ROW = 36` above the component and `virtual={{ size: ROW }}`. `+`, `-`, `*` and `/` work between such numbers.";
pub(crate) const DIAGNOSTIC_HINT_VIRTUAL_CONTAINER: &str = "Render the rows in a list (`<ul>`, `<ol>`, `<menu>` or a static `role` such as `list`, `listbox` or `feed`), a table or a grid.";
pub(crate) const DIAGNOSTIC_HINT_EVENT_HANDLER: &str =
    "Use a bare handler or `on(handler, options?)`; the JSX attribute supplies the event name.";
pub(crate) const DIAGNOSTIC_HINT_REMOVED_API: &str = "Export a PascalCase function component and use state(), computed(), and event() from @naos-ui/core instead.";
pub(crate) const DIAGNOSTIC_HINT_SHOW: &str =
    "Use explicit <Show when={...} fallback={...}> or <Switch>/<Match> control flow.";
pub(crate) const DIAGNOSTIC_HINT_CONDITIONAL_JSX: &str = "For example, replace `{open() ? <Panel /> : <Empty />}` with `<Show when={open()} fallback={<Empty />}><Panel /></Show>`.";
pub(crate) const DIAGNOSTIC_HINT_SWITCH: &str = "Use static <Switch> children with <Match when={...}> arms and one optional trailing <Match> default.";
pub(crate) const DIAGNOSTIC_HINT_PROP_NAME_CONFLICT: &str = "Rename the prop (for example `itemId` instead of `id`), or give it a type the HTMLElement member accepts.";
pub(crate) const DIAGNOSTIC_HINT_FORM_CONTROL_DISABLED: &str = "Pass one of the component's boolean props, for example `disabled`. A disabled <fieldset> turns that prop on. Leave the option out if the control has no such prop.";
pub(crate) const DIAGNOSTIC_HINT_SETUP_STATEMENT: &str = "Component setup keeps state(), computed(), event(), formControl(), effect(), inspect(), onConnected()/onDisconnected(), and one JSX return. Inline handlers in JSX attributes, for example `onClick={() => count.set(count() + 1)}`, and derive values with computed(). Helpers and constants that need no per-instance state can live at module scope, outside the component function.";
pub(crate) const DIAGNOSTIC_HINT_MODULE_CODE: &str = "Module code outside the component runs once per module, like any ES module code. Keep markup in the component's returned template and refer to the component by its tag.";
pub(crate) const DIAGNOSTIC_HINT_COMPONENT_NAME: &str = "Name the component with ASCII letters and digits, for example `FooBar`; the tag name is derived from it.";
pub(crate) const DIAGNOSTIC_HINT_PROP_TYPES: &str = "Align the prop's TypeScript annotation and its default literal; string, boolean, and number props observe HTML attributes while other types stay property-only.";
pub(crate) const DIAGNOSTIC_HINT_RESERVED_NAME: &str = "Rename the variable, function, parameter, or import, for example by dropping the `__naos` prefix.";
pub(crate) const DIAGNOSTIC_HINT_REFLECT_PROP: &str = "List only declared string, boolean, or number prop names in `options.reflect`, or pass a boolean literal.";

pub(crate) const DIAGNOSTIC_CODE_DSD_INPUT: &str = "NAOS_DSD_INPUT";
pub(crate) const DIAGNOSTIC_CODE_INVALID_DOM_BACKEND: &str = "NAOS_INVALID_DOM_BACKEND";
pub(crate) const DIAGNOSTIC_CODE_INVALID_PACKAGE_CONTEXT: &str = "NAOS_INVALID_PACKAGE_CONTEXT";
pub(crate) const DIAGNOSTIC_CODE_INVALID_COMPONENT_NAME: &str = "NAOS_INVALID_COMPONENT_NAME";
pub(crate) const DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED: &str =
    "NAOS_COMPONENT_TEMPLATE_REQUIRED";
pub(crate) const DIAGNOSTIC_CODE_REMOVED_AUTHORING_API: &str = "NAOS_REMOVED_AUTHORING_API";
#[cfg(test)]
pub(crate) const DIAGNOSTIC_CODE_TEMPLATE_PARSE: &str = "NAOS_TEMPLATE_PARSE";
pub(crate) const DIAGNOSTIC_CODE_TEMPLATE_BACKEND_INELIGIBLE: &str =
    "NAOS_TEMPLATE_BACKEND_INELIGIBLE";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS: &str =
    "NAOS_UNSUPPORTED_COMPONENT_OPTIONS";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX: &str =
    "NAOS_UNSUPPORTED_CONDITIONAL_JSX";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK: &str =
    "NAOS_UNSUPPORTED_COMPUTED_CALLBACK";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK: &str =
    "NAOS_UNSUPPORTED_EFFECT_CALLBACK";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS: &str =
    "NAOS_UNSUPPORTED_FUNCTION_PROPS";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER: &str =
    "NAOS_UNSUPPORTED_FACTORY_RENDER";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER: &str = "NAOS_UNSUPPORTED_LIST_RENDERER";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER: &str = "NAOS_UNSUPPORTED_EVENT_HANDLER";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK: &str = "NAOS_UNSUPPORTED_SHOW_FALLBACK";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH: &str = "NAOS_UNSUPPORTED_SWITCH_MATCH";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_SETUP_STATEMENT: &str =
    "NAOS_UNSUPPORTED_SETUP_STATEMENT";
pub(crate) const DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX: &str = "NAOS_UNSUPPORTED_SYNTAX";
pub(crate) const DIAGNOSTIC_CODE_PROP_TYPE_MISMATCH: &str = "NAOS_PROP_TYPE_MISMATCH";
pub(crate) const DIAGNOSTIC_CODE_PROP_NAME_CONFLICT: &str = "NAOS_PROP_NAME_CONFLICT";
pub(crate) const DIAGNOSTIC_CODE_INVALID_REFLECT_PROP: &str = "NAOS_INVALID_REFLECT_PROP";
pub(crate) const DIAGNOSTIC_CODE_RESERVED_NAME: &str = "NAOS_RESERVED_NAME";
pub(crate) const DIAGNOSTIC_CODE_NESTING_TOO_DEEP: &str = "NAOS_NESTING_TOO_DEEP";

/// Base URL of the diagnostic catalog. Every catalog row carries an anchor
/// named after its lowercased code.
const DIAGNOSTIC_DOCS_BASE_URL: &str =
    "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md";

/// Returns the stable documentation URL for a diagnostic code.
#[must_use]
pub fn diagnostic_docs_url(code: &str) -> String {
    format!("{DIAGNOSTIC_DOCS_BASE_URL}#{}", code.to_ascii_lowercase())
}

/// One error reported by the TypeScript/TSX parser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseErrorDetail {
    /// Parser message.
    pub message: String,
    /// Parser help text, when it offers one.
    pub hint: Option<String>,
    /// UTF-8 span of the parser's primary label, when it has one.
    pub span: Option<DiagnosticSpan>,
}

/// Shared result type for compiler operations.
pub type CompilerResult<T> = Result<T, CompilerError>;

/// Error type for host-neutral compiler failures.
#[derive(Debug, Error)]
pub enum CompilerError {
    /// The TypeScript/TSX parser rejected the module.
    #[error("Parse error in {filename}: {messages}")]
    ParseModuleSource {
        /// Module filename presented to the parser.
        filename: String,
        /// Joined parser diagnostics.
        messages: String,
        /// Individual parser errors, each with its own location.
        errors: Vec<ParseErrorDetail>,
    },
    /// No supported component declaration could be found.
    #[error("No Naos component declaration was found in {filename}.")]
    ComponentNotFound {
        /// Module filename being analyzed.
        filename: String,
    },
    /// The requested compiler feature is not implemented yet.
    #[error("{message}")]
    Unsupported {
        /// Stable diagnostic code.
        code: &'static str,
        /// Optional remediation hint.
        hint: &'static str,
        /// Human-readable diagnostic message.
        message: String,
        /// Optional UTF-8 source span.
        span: Option<DiagnosticSpan>,
    },
}

impl CompilerError {
    /// Points an unsupported-syntax error without a location at `span`.
    #[must_use]
    pub(crate) fn with_default_span(mut self, default_span: DiagnosticSpan) -> Self {
        if let Self::Unsupported { span, .. } = &mut self
            && span.is_none()
        {
            *span = Some(default_span);
        }
        self
    }

    /// Converts this compiler error into structured diagnostics.
    #[must_use]
    pub fn diagnostics(&self, fallback_filename: &str) -> Vec<CompilerDiagnostic> {
        self.diagnostics_with_source(fallback_filename, None)
    }

    /// Converts this compiler error into structured diagnostics, resolving
    /// line/column locations from the module source when available.
    #[must_use]
    pub fn diagnostics_with_source(
        &self,
        fallback_filename: &str,
        source: Option<&str>,
    ) -> Vec<CompilerDiagnostic> {
        let mut diagnostics = self.base_diagnostics(fallback_filename);
        for diagnostic in &mut diagnostics {
            diagnostic.docs_url = Some(diagnostic_docs_url(&diagnostic.code));
            if let Some(source) = source {
                diagnostic.loc = diagnostic
                    .span
                    .and_then(|span| location_for_span(source, span));
            }
        }
        diagnostics
    }

    fn base_diagnostics(&self, fallback_filename: &str) -> Vec<CompilerDiagnostic> {
        let diagnostic = match self {
            Self::ParseModuleSource {
                filename,
                messages,
                errors,
            } => return parse_diagnostics(filename, messages, errors),
            Self::ComponentNotFound { filename } => CompilerDiagnostic {
                code: "NAOS_COMPONENT_NOT_FOUND".to_owned(),
                filename: filename.clone(),
                hint: Some(
                    "Export a PascalCase function component declaration, for example `export function Counter({ label = \"\" }) { ... }`. Arrow functions and `export const` components are not supported.".to_owned(),
                ),
                message: self.to_string(),
                loc: None,
                severity: DiagnosticSeverity::Error,
                span: None,
                docs_url: None,
            },
            Self::Unsupported {
                code,
                hint,
                message,
                span,
            } => CompilerDiagnostic {
                code: (*code).to_owned(),
                filename: fallback_filename.to_owned(),
                hint: Some((*hint).to_owned()),
                message: message.clone(),
                loc: None,
                severity: DiagnosticSeverity::Error,
                span: *span,
                docs_url: None,
            },
        };
        vec![diagnostic]
    }
}

/// One diagnostic per parser error, each with the parser's own location and
/// help text, so editors and the Vite overlay can show a code frame.
fn parse_diagnostics(
    filename: &str,
    messages: &str,
    errors: &[ParseErrorDetail],
) -> Vec<CompilerDiagnostic> {
    let diagnostic = |message: &str, hint: Option<&str>, span| CompilerDiagnostic {
        code: "NAOS_PARSE_MODULE_SOURCE".to_owned(),
        filename: filename.to_owned(),
        hint: Some(hint.map_or_else(
            || "Fix the TypeScript/TSX syntax before Naos analysis runs.".to_owned(),
            ToOwned::to_owned,
        )),
        message: message.to_owned(),
        loc: None,
        severity: DiagnosticSeverity::Error,
        span,
        docs_url: None,
    };
    if errors.is_empty() {
        return vec![diagnostic(messages, None, None)];
    }
    errors
        .iter()
        .map(|error| diagnostic(&error.message, error.hint.as_deref(), error.span))
        .collect()
}

pub(crate) fn dsd_input(message: impl Into<String>) -> CompilerError {
    unsupported_with_code(
        DIAGNOSTIC_CODE_DSD_INPUT,
        message,
        DIAGNOSTIC_HINT_DSD_INPUTS,
    )
}

pub(crate) fn invalid_package_context(message: impl Into<String>) -> CompilerError {
    unsupported_with_code(
        DIAGNOSTIC_CODE_INVALID_PACKAGE_CONTEXT,
        message,
        "Pass a package name, optional version, and a valid package-derived tag prefix.",
    )
}

pub(crate) fn removed_authoring_api_with_span(
    message: impl Into<String>,
    span: DiagnosticSpan,
) -> CompilerError {
    unsupported_with_code_and_span(
        DIAGNOSTIC_CODE_REMOVED_AUTHORING_API,
        message,
        DIAGNOSTIC_HINT_REMOVED_API,
        span,
    )
}

pub(crate) fn unsupported(message: impl Into<String>) -> CompilerError {
    unsupported_with_code(
        DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
        message,
        DIAGNOSTIC_HINT_AUTHORING_LIMITATIONS,
    )
}

pub(crate) fn unsupported_with_code(
    code: &'static str,
    message: impl Into<String>,
    hint: &'static str,
) -> CompilerError {
    CompilerError::Unsupported {
        code,
        hint,
        message: message.into(),
        span: None,
    }
}

pub(crate) fn unsupported_with_code_and_span(
    code: &'static str,
    message: impl Into<String>,
    hint: &'static str,
    span: DiagnosticSpan,
) -> CompilerError {
    CompilerError::Unsupported {
        code,
        hint,
        message: message.into(),
        span: Some(span),
    }
}

pub(crate) fn unsupported_at(
    message: impl Into<String>,
    span: Option<DiagnosticSpan>,
) -> CompilerError {
    unsupported_with_code_at(
        DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
        message,
        DIAGNOSTIC_HINT_AUTHORING_LIMITATIONS,
        span,
    )
}

pub(crate) fn unsupported_with_code_at(
    code: &'static str,
    message: impl Into<String>,
    hint: &'static str,
    span: Option<DiagnosticSpan>,
) -> CompilerError {
    CompilerError::Unsupported {
        code,
        hint,
        message: message.into(),
        span,
    }
}

/// Resolves a UTF-8 byte span to one-based line/column positions.
///
/// Columns count Unicode scalar values. Spans that fall outside the source
/// resolve to `None` instead of panicking.
#[must_use]
pub fn location_for_span(source: &str, span: DiagnosticSpan) -> Option<DiagnosticLocation> {
    if span.start > span.end || span.end > source.len() {
        return None;
    }
    let (start_line, start_column) = line_column_at(source, span.start)?;
    let (end_line, end_column) = line_column_at(source, span.end)?;
    Some(DiagnosticLocation {
        start_line,
        start_column,
        end_line,
        end_column,
    })
}

fn line_column_at(source: &str, offset: usize) -> Option<(usize, usize)> {
    if !source.is_char_boundary(offset) {
        return None;
    }
    let prefix = &source[..offset];
    let line = prefix.matches('\n').count() + 1;
    let line_start = prefix.rfind('\n').map_or(0, |index| index + 1);
    let column = prefix[line_start..].chars().count() + 1;
    Some((line, column))
}
