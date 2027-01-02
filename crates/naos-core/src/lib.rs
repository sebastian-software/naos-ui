#![warn(missing_docs, rustdoc::broken_intra_doc_links)]
//! Rust compiler core for Naos.
//!
//! The core owns host-neutral compiler semantics. TypeScript packages call into
//! this crate through a thin Node binding and keep bundler integration outside
//! the semantic pipeline.

mod ast;
mod codegen;
mod dom_members;
mod error;
mod model;
mod naming;
mod parse;
mod props;
mod source_map;
mod static_number;
mod strip_types;

pub use codegen::{
    DomBackend, render_declarative_shadow_dom_module,
    render_declarative_shadow_dom_module_with_inline_styles,
};
pub use error::{
    CompilerError, CompilerResult, ParseErrorDetail, diagnostic_docs_url, location_for_span,
};
pub use model::{
    AttributeValue, CompileMode, CompilerDiagnostic, ComponentImport, ComponentModule,
    ComponentOptions, ComputedDefinition, DeclarativeShadowDomRenderResult, DiagnosticLocation,
    DiagnosticSeverity, DiagnosticSpan, EffectDefinition, EventDefinition, EventDispatchOptions,
    InspectDefinition, KeyedSelectorDefinition, PackageContext, PropAccess, PropDefinition,
    PropKind, PropReflection, SourceMap, StateDefinition, StateKind, StyleImport,
    TemplateAttribute, TemplateChild, TemplateElement, TemplateEventHandler, TemplateList,
    TemplateListKey, TemplateListKind, TemplateListMotion, TransformRequest, TransformResult,
};
pub use parse::analyze_component_module;

/// Transforms a TSX component module into a plain JavaScript Custom Element
/// module with the imperative DOM backend.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the TSX template uses a
/// pattern outside the current compiler milestone, or component code uses
/// TypeScript syntax that doesn't erase to JavaScript (such as `enum`).
pub fn transform_component_module(
    source: &str,
    filename: &str,
    package: &PackageContext,
) -> CompilerResult<TransformResult> {
    codegen::transform_component_module(source, filename, package)
}

/// Transforms a TSX component module into a plain JavaScript Custom Element
/// module with an explicit DOM construction backend.
///
/// TypeScript syntax in authored expressions, handlers, effects, callbacks, and
/// module statements is erased directly from the initial AST parse while
/// preserving line breaks and columns for the source map.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the requested backend is not
/// eligible for the complete component, code generation fails, or component
/// code uses TypeScript syntax that doesn't erase to JavaScript.
pub fn transform_component_module_with_dom_backend(
    source: &str,
    filename: &str,
    package: &PackageContext,
    dom_backend: DomBackend,
) -> CompilerResult<TransformResult> {
    codegen::transform_component_module_with_dom_backend(source, filename, package, dom_backend)
}

/// Transforms a TSX component module with explicit DOM backend and source-map
/// generation controls.
///
/// Passing `sourcemap: false` skips source-map generation entirely.
///
/// # Errors
///
/// Returns [`CompilerError`] when analysis fails, the requested backend is not
/// eligible for the complete component, code generation fails, or component
/// code uses TypeScript syntax that doesn't erase to JavaScript.
pub fn transform_component_module_with_options(
    source: &str,
    filename: &str,
    package: &PackageContext,
    dom_backend: DomBackend,
    sourcemap: bool,
) -> CompilerResult<TransformResult> {
    codegen::transform_component_module_with_options(
        source,
        filename,
        package,
        dom_backend,
        sourcemap,
    )
}

/// Transforms a component module described by a [`TransformRequest`].
///
/// # Errors
///
/// Returns [`CompilerError`] when `dom_backend` is invalid, analysis fails, the
/// requested backend is ineligible, code generation fails, or component code
/// uses non-erasable TypeScript syntax.
pub fn transform_component_request(request: &TransformRequest) -> CompilerResult<TransformResult> {
    let dom_backend = DomBackend::parse(request.dom_backend.as_deref())?;
    codegen::transform_component_module_with_mode(
        &request.source,
        &request.filename,
        &request.package,
        dom_backend,
        request.sourcemap.unwrap_or(true),
        request.mode.unwrap_or_default(),
    )
}

/// Returns version metadata for the loaded compiler core.
#[must_use]
pub fn core_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::{
        AttributeValue, CompilerResult, ComponentModule, DeclarativeShadowDomRenderResult,
        DiagnosticSeverity, DiagnosticSpan, DomBackend, PackageContext, PropKind, PropReflection,
        StateKind, TemplateAttribute, TemplateChild, TemplateListKey, TemplateListKind,
        TemplateListMotion, TransformResult, core_version, location_for_span,
    };
    use super::{
        analyze_component_module as analyze_component_module_with_package,
        render_declarative_shadow_dom_module as render_declarative_shadow_dom_module_with_package,
        render_declarative_shadow_dom_module_with_inline_styles as render_declarative_shadow_dom_module_with_inline_styles_and_package,
        transform_component_module as transform_component_module_with_package,
        transform_component_module_with_dom_backend as transform_component_module_with_dom_backend_with_package,
    };
    use crate::dom_members;
    use crate::error::{
        DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED, DIAGNOSTIC_CODE_DSD_INPUT,
        DIAGNOSTIC_CODE_INVALID_DOM_BACKEND, DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
        DIAGNOSTIC_CODE_PROP_NAME_CONFLICT, DIAGNOSTIC_CODE_PROP_TYPE_MISMATCH,
        DIAGNOSTIC_CODE_REMOVED_AUTHORING_API, DIAGNOSTIC_CODE_RESERVED_NAME,
        DIAGNOSTIC_CODE_TEMPLATE_BACKEND_INELIGIBLE, DIAGNOSTIC_CODE_TEMPLATE_PARSE,
        DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
        DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK, DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
        DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK, DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER,
        DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER, DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS,
        DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER, DIAGNOSTIC_CODE_UNSUPPORTED_SETUP_STATEMENT,
        DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK, DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
        DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
    };

    fn test_package() -> PackageContext {
        PackageContext {
            name: "@naos-ui/test".to_owned(),
            version: Some("1.0.0".to_owned()),
            tag_prefix: "x".to_owned(),
        }
    }

    fn analyze_component_module(source: &str, filename: &str) -> CompilerResult<ComponentModule> {
        analyze_component_module_with_package(source, filename, &test_package())
    }

    fn transform_component_module(source: &str, filename: &str) -> CompilerResult<TransformResult> {
        transform_component_module_with_package(source, filename, &test_package())
    }

    fn transform_component_module_with_dom_backend(
        source: &str,
        filename: &str,
        dom_backend: DomBackend,
    ) -> CompilerResult<TransformResult> {
        transform_component_module_with_dom_backend_with_package(
            source,
            filename,
            &test_package(),
            dom_backend,
        )
    }

    fn render_declarative_shadow_dom_module(
        source: &str,
        filename: &str,
        props_json: Option<&str>,
    ) -> CompilerResult<DeclarativeShadowDomRenderResult> {
        render_declarative_shadow_dom_module_with_package(
            source,
            filename,
            &test_package(),
            props_json,
        )
    }

    fn render_declarative_shadow_dom_module_with_inline_styles(
        source: &str,
        filename: &str,
        props_json: Option<&str>,
        inline_styles_json: Option<&str>,
    ) -> CompilerResult<DeclarativeShadowDomRenderResult> {
        render_declarative_shadow_dom_module_with_inline_styles_and_package(
            source,
            filename,
            &test_package(),
            props_json,
            inline_styles_json,
        )
    }

    #[test]
    fn core_version_should_match_crate_version() {
        assert_eq!(core_version(), env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn template_dom_backend_should_clone_static_skeletons_and_keep_only_live_holes() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function StatusPanel() {
              const count = state(0);

              return (
                <section class="panel">
                  <h2>Status</h2>
                  <button data-count={count()} onClick={() => count.set(count() + 1)}>
                    Count: {count()}
                  </button>
                </section>
              );
            }
        "#;

        let result = transform_component_module_with_dom_backend(
            source,
            "status-panel.wc.tsx",
            DomBackend::Template,
        )
        .expect("template-safe component should compile with the template backend");

        assert!(result.code.contains("__naosCreateTemplate`"));
        assert!(!result.code.contains("__naosCreateTemplate("));
        assert!(result.code.contains("panel"));
        assert!(result.code.contains("content.cloneNode(true)"));
        assert!(!result.code.contains("resolveTemplateHoles"));
        assert!(!result.code.contains("childNodes"));
        assert!(result.code.contains("firstChild"));
        assert!(result.code.contains("nextSibling"));
        assert!(result.code.contains("<!--naos-hole-->"));
        assert!(result.code.contains("this.#node2"));
        assert!(!result.code.contains("this.#node0;"));
        assert!(!result.code.contains("this.#node1;"));
        assert!(!result.code.contains("__naosEl(\"section\""));
        assert!(!result.code.contains("__naosEl(\"button\""));

        let dsd = render_declarative_shadow_dom_module(source, "status-panel.wc.tsx", None)
            .expect("the server renderer should stay independent from browser template creation");
        assert!(dsd.template_html.contains("data-naos-node=\"node2\""));
        assert!(dsd.template_html.contains("<!--naos:text2-->0<!--/-->"));
        // Static nodes and text get no hydration markers (#452).
        assert!(!dsd.template_html.contains("data-naos-node=\"node0\""));
        assert!(!dsd.template_html.contains("<!--naos:text1-->"));
        assert!(!dsd.template_html.contains("data-naos-text"));
        assert!(dsd.template_html.contains("<h2>Status</h2>"));
    }

    #[test]
    fn template_dom_backend_should_escape_static_html_for_a_tagged_template_literal() {
        let source = r#"
            export function Note() {
              return <section title="a`b ${c} \d">Note</section>;
            }
        "#;

        let result = transform_component_module_with_dom_backend(
            source,
            "x-note.wc.tsx",
            DomBackend::Template,
        )
        .expect("template-safe component should compile with the template backend");

        // The cooked literal must equal the static HTML, and `${` must not
        // open a substitution the runtime would reject.
        assert!(
            result.code.contains(
                r#"__naosCreateTemplate`<section title="a\`b \${c} \\d">Note</section>`"#
            ),
            "{}",
            result.code
        );
    }

    #[test]
    fn template_dom_backend_should_assign_holes_before_reapplying_spread_overrides() {
        let source = r#"
            export function Chip({ extras = {} }) {
              return <div><span {...extras} class="chip" hidden>Label</span></div>;
            }
        "#;

        let result = transform_component_module_with_dom_backend(
            source,
            "chip.wc.tsx",
            DomBackend::Template,
        )
        .expect("a static spread override should compile with the template backend");
        let mount = result
            .code
            .split("    mount(__naosInstance) {")
            .nth(1)
            .and_then(|source| source.split("    hydrate(__naosInstance) {").next())
            .expect("generated component should include mount and hydration methods");

        let hole_assignment = mount
            .find("this.#node1 = n0.firstChild;")
            .expect("the spread element should receive a template hole");
        let class_override = mount
            .find("this.#node1.setAttribute(\"class\", \"chip\");")
            .expect("the static class should be reapplied after the spread");
        let hidden_override = mount
            .find("this.#node1.setAttribute(\"hidden\", \"\");")
            .expect("the static boolean should be reapplied after the spread");

        assert!(hole_assignment < class_override);
        assert!(hole_assignment < hidden_override);
    }

    #[test]
    fn template_dom_backend_should_reject_parser_sensitive_html() {
        for (filename, template) in [
            (
                "nested-button.wc.tsx",
                "<button><button>Inner</button></button>",
            ),
            (
                "nested-list-item.wc.tsx",
                "<ul><li><li>Inner</li></li></ul>",
            ),
            (
                "nested-definition.wc.tsx",
                "<dl><dt><dd><dt>Inner</dt></dd></dt></dl>",
            ),
            (
                "pre.wc.tsx",
                "<pre>Leading newline is parser-sensitive</pre>",
            ),
            ("p-block-child.wc.tsx", "<p><div>Closes p</div></p>"),
            (
                "nested-anchor.wc.tsx",
                "<a href=\"/\"><a href=\"/x\">Nested</a></a>",
            ),
            (
                "nested-form.wc.tsx",
                "<form><form><button>Go</button></form></form>",
            ),
            (
                "table-direct-tr.wc.tsx",
                "<table><tr><td>Implicit tbody</td></tr></table>",
            ),
            ("select-div.wc.tsx", "<select><div>Invalid</div></select>"),
            (
                "option-child.wc.tsx",
                "<select><option><b>Bold</b></option></select>",
            ),
        ] {
            let source = format!("export function InvalidNesting() {{ return {template}; }}");
            let error = transform_component_module_with_dom_backend(
                &source,
                filename,
                DomBackend::Template,
            )
            .expect_err("parser-sensitive HTML must stay on the imperative backend");

            assert_eq!(
                error.diagnostics(filename)[0].code,
                "NAOS_TEMPLATE_BACKEND_INELIGIBLE"
            );

            let auto =
                transform_component_module_with_dom_backend(&source, filename, DomBackend::Auto)
                    .expect(
                        "auto should keep parser-sensitive components on the imperative backend",
                    );
            assert!(!auto.code.contains("content.cloneNode(true)"));
        }
    }

    #[test]
    fn imperative_backend_should_hoist_maximal_static_subtrees_into_shared_templates() {
        let source = r#"
            import { Show, state } from "@naos-ui/core";

            export function StaticIsland({ label = "Hi" }: { label?: string } = {}) {
              const open = state(false);
              return (
                <section class="card">
                  <header class="head">
                    <h2>Static title</h2>
                    <p>Static <b>description</b></p>
                  </header>
                  <button onClick={() => open.set(!open())}>{label}</button>
                  <Show when={open()} fallback={<div class="empty"><span>Nothing</span><em>yet</em></div>}>
                    <p class="active"><span>Open</span>: {label}</p>
                  </Show>
                </section>
              );
            }
        "#;

        let result = transform_component_module(source, "static-island.wc.tsx")
            .expect("imperative transform should succeed");
        assert!(
            result.code.contains("let __naosStatic0, __naosStatic1;"),
            "{}",
            result.code
        );
        assert!(
            result.code.contains(
                "__naosCreateTemplate`<header class=\"head\"><h2>Static title</h2><p>Static <b>description</b></p></header>`"
            ),
            "{}",
            result.code
        );
        assert!(
            result.code.contains(
                "__naosCreateTemplate`<div class=\"empty\"><span>Nothing</span><em>yet</em></div>`"
            ),
            "{}",
            result.code
        );
        assert!(
            !result.code.contains("__naosEl(\"header\""),
            "{}",
            result.code
        );
        assert!(!result.code.contains("__naosEl(\"h2\""), "{}", result.code);
        assert!(!result.code.contains("__naosEl(\"b\""), "{}", result.code);
        // Bound button stays imperative.
        assert!(
            result.code.contains("__naosEl(\"button\""),
            "{}",
            result.code
        );
    }

    #[test]
    fn template_backend_should_support_widened_tags_form_controls_and_list_islands() {
        let source = r#"
            import { For, Index, formControl, state } from "@naos-ui/core";

            export function RichTemplate({ label = "Field" }: { label?: string } = {}) {
              const items = state([{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }]);
              const tags = state(["a", "b"]);
              const value = state("");
              const control = formControl({ value: () => value() });
              return (
                <form class="shell">
                  <label>
                    <p><span>{label}</span></p>
                    <input value={value()} onInput={(event) => value.set((event.target as HTMLInputElement).value)} />
                  </label>
                  <a href="/docs">Docs</a>
                  <slot name="hint" />
                  <ui-badge data-label={label}><slot /></ui-badge>
                  <table>
                    <thead><tr><th>Name</th></tr></thead>
                    <tbody>
                      <For each={items()}>{(item) => <tr key={item.id}><td>{item.name}</td></tr>}</For>
                    </tbody>
                  </table>
                  <div class="tags">
                    <Index each={tags()}>{(tag) => <span>{tag()}</span>}</Index>
                    <span class="tail">end</span>
                  </div>
                </form>
              );
            }
        "#;

        let result = transform_component_module_with_dom_backend(
            source,
            "rich-template.wc.tsx",
            DomBackend::Template,
        )
        .expect("widened tags, formControl, and list islands should compile in template backend");

        assert!(
            result.code.contains("__naosCreateTemplate`"),
            "{}",
            result.code
        );
        assert!(
            result
                .code
                .contains("static #kernelSpec = __naosDefineForm(this, {"),
            "{}",
            result.code
        );
        assert!(
            result.code.contains("<slot name=\"hint\"></slot>"),
            "{}",
            result.code
        );
        assert!(
            result.code.contains("<ui-badge><slot></slot></ui-badge>"),
            "{}",
            result.code
        );
        assert!(
            result
                .code
                .contains("<table><thead><tr><th>Name</th></tr></thead><tbody></tbody></table>"),
            "{}",
            result.code
        );
        assert!(
            result
                .code
                .contains("<span style=\"display: contents\" data-naos-control=\"for\"></span>"),
            "{}",
            result.code
        );
        assert!(
            result.code.contains("__naosReconcileKeyedList"),
            "{}",
            result.code
        );
    }

    #[test]
    fn auto_dom_backend_should_select_templates_only_when_the_generated_module_is_smaller() {
        let source = r#"
            export function StaticTree() {
              return (
                <section class="shell">
                  <div><div><div><div><div><div><div><div><div><div>
                    <span>Reusable static DOM skeleton</span>
                  </div></div></div></div></div></div></div></div></div></div>
                </section>
              );
            }
        "#;

        let result = transform_component_module_with_dom_backend(
            source,
            "static-tree.wc.tsx",
            DomBackend::Auto,
        )
        .expect("static component should compile with auto selection");

        assert!(result.code.contains("content.cloneNode(true)"));
        assert!(!result.code.contains("__naosEl(\"section\""));
    }

    #[test]
    fn template_dom_backend_should_fall_back_as_a_complete_component_for_control_flow() {
        let source = r#"
            import { Show, state } from "@naos-ui/core";

            export function Toggle() {
              const visible = state(true);
              return <Show when={visible()}><span>Visible</span></Show>;
            }
        "#;

        let auto =
            transform_component_module_with_dom_backend(source, "toggle.wc.tsx", DomBackend::Auto)
                .expect("auto should retain imperative control-flow semantics");
        assert!(auto.code.contains("__naosEl(\"span\""));
        assert!(!auto.code.contains("content.cloneNode(true)"));

        let error = transform_component_module_with_dom_backend(
            source,
            "toggle.wc.tsx",
            DomBackend::Template,
        )
        .expect_err("forced template mode should explain the ineligible complete component");
        assert_eq!(
            error.diagnostics("toggle.wc.tsx")[0].code,
            "NAOS_TEMPLATE_BACKEND_INELIGIBLE"
        );
    }

    #[test]
    fn diagnostic_catalog_code_literals_should_stay_stable() {
        let codes = [
            (DIAGNOSTIC_CODE_DSD_INPUT, "NAOS_DSD_INPUT"),
            (
                DIAGNOSTIC_CODE_INVALID_DOM_BACKEND,
                "NAOS_INVALID_DOM_BACKEND",
            ),
            (
                DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED,
                "NAOS_COMPONENT_TEMPLATE_REQUIRED",
            ),
            (
                DIAGNOSTIC_CODE_REMOVED_AUTHORING_API,
                "NAOS_REMOVED_AUTHORING_API",
            ),
            (DIAGNOSTIC_CODE_RESERVED_NAME, "NAOS_RESERVED_NAME"),
            (DIAGNOSTIC_CODE_TEMPLATE_PARSE, "NAOS_TEMPLATE_PARSE"),
            (
                DIAGNOSTIC_CODE_TEMPLATE_BACKEND_INELIGIBLE,
                "NAOS_TEMPLATE_BACKEND_INELIGIBLE",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "NAOS_UNSUPPORTED_COMPONENT_OPTIONS",
            ),
            (
                DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
                "NAOS_INVALID_REFLECT_PROP",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
                "NAOS_UNSUPPORTED_CONDITIONAL_JSX",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
                "NAOS_UNSUPPORTED_COMPUTED_CALLBACK",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
                "NAOS_UNSUPPORTED_EFFECT_CALLBACK",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER,
                "NAOS_UNSUPPORTED_EVENT_HANDLER",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS,
                "NAOS_UNSUPPORTED_FUNCTION_PROPS",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER,
                "NAOS_UNSUPPORTED_FACTORY_RENDER",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "NAOS_UNSUPPORTED_LIST_RENDERER",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_SETUP_STATEMENT,
                "NAOS_UNSUPPORTED_SETUP_STATEMENT",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                "NAOS_UNSUPPORTED_SHOW_FALLBACK",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_SWITCH_MATCH,
                "NAOS_UNSUPPORTED_SWITCH_MATCH",
            ),
            (
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX,
                "NAOS_UNSUPPORTED_SYNTAX",
            ),
        ];

        for (actual, expected) in codes {
            assert_eq!(actual, expected);
        }
    }

    fn assert_diagnostic<T: std::fmt::Debug>(
        result: Result<T, super::CompilerError>,
        filename: &str,
        code: &str,
        message: &str,
        hint: &str,
    ) {
        let error = result.expect_err("fixture should fail with a diagnostic");
        let diagnostics = error.diagnostics(filename);
        let diagnostic = diagnostics
            .first()
            .expect("compiler error should expose diagnostics");

        assert_eq!(diagnostic.code, code, "{filename}");
        assert_eq!(diagnostic.severity, DiagnosticSeverity::Error, "{filename}");
        assert_eq!(diagnostic.filename, filename);
        assert!(
            diagnostic.message.contains(message),
            "{filename} message should contain {message:?}, got {:?}",
            diagnostic.message
        );
        if let Some(span) = diagnostic.span {
            assert!(span.start < span.end, "{filename} span should be non-empty");
        }
        let diagnostic_hint = diagnostic.hint.as_deref().expect("hint should be present");
        assert!(
            diagnostic_hint.contains(hint),
            "{filename} hint should contain {hint:?}, got {diagnostic_hint:?}"
        );
    }

    fn assert_diagnostic_source_span<T: std::fmt::Debug>(
        result: Result<T, super::CompilerError>,
        source: &str,
        filename: &str,
        expected_source: &str,
    ) {
        let error = result.expect_err("fixture should fail with a diagnostic");
        let diagnostic = error
            .diagnostics(filename)
            .into_iter()
            .next()
            .expect("compiler error should expose diagnostics");
        let span = diagnostic
            .span
            .expect("diagnostic should expose a source span");

        assert_eq!(
            &source[span.start..span.end],
            expected_source,
            "{filename} span should point at the rejected source"
        );
    }

    #[test]
    fn compiler_diagnostics_should_use_catalog_codes_and_hints() {
        let cases = [
            (
                "removed-signal.wc.tsx",
                r#"
                    import { signal } from "@naos-ui/core";

                    export function RemovedSignal() {
                      const count = signal(0);
                      return <button>{count()}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_REMOVED_AUTHORING_API,
                "signal() was removed",
                "Export a PascalCase function component",
            ),
            (
                "unsupported-options.wc.tsx",
                r#"
                    import { state, type ComponentOptions } from "@naos-ui/core";

                    export const options = {
                      shadow: false,
                    } satisfies ComponentOptions;

                    export function UnsupportedOptions() {
                      const count = state(0);
                      return <button>{count()}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "Component options only support `styles`",
                "export const options",
            ),
            (
                "rest-props.wc.tsx",
                r#"
                    export function RestProps({ label = "Count", ...rest }: RestProps = {}) {
                      return <button>{label}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_FUNCTION_PROPS,
                "rest props are not supported",
                "Declare explicit destructured props",
            ),
            (
                "missing-template.wc.tsx",
                r#"
                    import { effect, state } from "@naos-ui/core";

                    export function MissingTemplate() {
                      const count = state(0);
                      effect(() => count.set(1));
                    }
                "#,
                DIAGNOSTIC_CODE_COMPONENT_TEMPLATE_REQUIRED,
                "must return a TSX template",
                "single JSX return",
            ),
            (
                "factory-render.wc.tsx",
                r#"
                    import { state } from "@naos-ui/core";

                    export function FactoryRender() {
                      const count = state(0);
                      return () => <button>{count()}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER,
                "return () => JSX",
                "single JSX template",
            ),
            (
                "factory-render-block.wc.tsx",
                r#"
                    import { state } from "@naos-ui/core";

                    export function FactoryRenderBlock() {
                      const count = state(0);
                      return () => {
                        return <button>{count()}</button>;
                      };
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_FACTORY_RENDER,
                "instance setup declarations",
                "single JSX template",
            ),
            (
                "computed-block.wc.tsx",
                r#"
                    import { computed, state } from "@naos-ui/core";

                    export function ComputedBlock() {
                      const count = state(0);
                      const doubled = computed(() => {
                        return count() * 2;
                      });
                      return <button>{doubled()}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
                "computed() must use an expression body",
                "(() =>",
            ),
            (
                "effect-malformed-callback.wc.tsx",
                r#"
                    import { effect, state } from "@naos-ui/core";

                    export function EffectMalformedCallback() {
                      const count = state(0);
                      effect((() => {
                        count.set(1);
                      }) satisfies () => void);
                      return <button>{count()}</button>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
                "effect() requires an arrow function callback",
                "(() =>",
            ),
            (
                "unkeyed-map.wc.tsx",
                r#"
                    import { computed } from "@naos-ui/core";

                    export function UnkeyedMap() {
                      const items = computed(() => ["One", "Two"]);
                      return <ul>{items().map((item) => <li>{item}</li>)}</ul>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER,
                "require a key attribute",
                "keyed .map()",
            ),
            (
                "conditional-jsx.wc.tsx",
                r#"
                    import { state } from "@naos-ui/core";

                    export function ConditionalJsx() {
                      const ready = state(false);
                      return <section>{ready() ? <span>Ready</span> : <span>Waiting</span>}</section>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
                "Conditional JSX expressions are not supported",
                "<Show",
            ),
            (
                "show-fallback.wc.tsx",
                r#"
                    import { Show, state } from "@naos-ui/core";

                    export function ShowFallback() {
                      const ready = state(false);
                      return <Show when={ready()} fallback><span>Ready</span></Show>;
                    }
                "#,
                DIAGNOSTIC_CODE_UNSUPPORTED_SHOW_FALLBACK,
                "Show fallback must have a value",
                "<Show",
            ),
        ];

        for (filename, source, code, message, hint) in cases {
            assert_diagnostic(
                transform_component_module(source, filename),
                filename,
                code,
                message,
                hint,
            );
        }

        assert_diagnostic(
            render_declarative_shadow_dom_module(
                r#"
                    export function Counter() {
                      return <button>Count</button>;
                    }
                "#,
                "counter.wc.tsx",
                Some("[]"),
            ),
            "counter.wc.tsx",
            DIAGNOSTIC_CODE_DSD_INPUT,
            "DSD prerender props must be a JSON object",
            "JSON objects",
        );
    }

    #[test]
    fn compiler_diagnostics_should_include_ast_source_spans() {
        let removed_signal_source = r#"
            import { signal } from "@naos-ui/core";

            export function RemovedSignal() {
              const count = signal(0);
              return <button>{count()}</button>;
            }
        "#;

        assert_diagnostic_source_span(
            transform_component_module(removed_signal_source, "removed-signal.wc.tsx"),
            removed_signal_source,
            "removed-signal.wc.tsx",
            "signal(0)",
        );

        let computed_block_source = r#"
            import { computed, state } from "@naos-ui/core";

            export function ComputedBlock() {
              const count = state(0);
              const doubled = computed(() => {
                return count() * 2;
              });
              return <button>{doubled()}</button>;
            }
        "#;

        assert_diagnostic_source_span(
            transform_component_module(computed_block_source, "computed-block.wc.tsx"),
            computed_block_source,
            "computed-block.wc.tsx",
            "() => {\n                return count() * 2;\n              }",
        );

        let factory_render_source = r#"
            import { state } from "@naos-ui/core";

            export function FactoryRender() {
              const count = state(0);
              return () => <button>{count()}</button>;
            }
        "#;

        assert_diagnostic_source_span(
            transform_component_module(factory_render_source, "factory-render.wc.tsx"),
            factory_render_source,
            "factory-render.wc.tsx",
            "() => <button>{count()}</button>",
        );
    }

    #[test]
    fn analyze_component_module_should_extract_counter_model() {
        let source = r#"
            import { event, state } from "@naos-ui/core";

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const change = event<number>("change");

              return (
                <button onClick={() => change.emit(count())}>
                  {label}: {count()}
                </button>
              );
            }
        "#;

        let module = match analyze_component_module(source, "counter.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };

        assert_eq!(module.tag_name, "x-counter");
        assert!(module.options.shadow);
        assert_eq!(module.props.len(), 1);
        assert_eq!(module.states.len(), 1);
        assert_eq!(module.states[0].kind, StateKind::State);
        assert_eq!(module.events.len(), 1);
        assert_eq!(module.template.tag_name, "button");
        assert_eq!(module.template.attributes.len(), 1);
        assert!(matches!(
            module.template.attributes.as_slice(),
            [TemplateAttribute::Named {
                name,
                value: AttributeValue::EventHandler(handler),
            }] if name == "onClick"
                && handler.handler_expression == "() => change.emit(count())"
                && handler.options_expression.is_none()
        ));
        assert!(matches!(
            module.template.children.as_slice(),
            [TemplateChild::Expression(expression), TemplateChild::Text(text), TemplateChild::Expression(_)]
                if expression == "label" && text == ": "
        ));
    }

    #[test]
    fn analyze_component_module_should_lower_jsx_comments_entities_and_regex_literals() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Probe() {
              const value = state("aa");

              return (
                <p title="Bread &amp; Butter">
                  Hello &amp; welcome{/* author note */}{/a{2}/.test(value())}
                </p>
              );
            }
        "#;

        let module = analyze_component_module(source, "probe.wc.tsx")
            .expect("valid TSX should lower into the compiler IR");

        assert!(matches!(
            module.template.attributes.as_slice(),
            [TemplateAttribute::Named {
                name,
                value: AttributeValue::Static(value),
            }] if name == "title" && value == "Bread & Butter"
        ));
        assert!(matches!(
            module.template.children.as_slice(),
            [TemplateChild::Text(text), TemplateChild::Expression(expression)]
                if text == "Hello & welcome" && expression == "/a{2}/.test(value())"
        ));
    }

    #[test]
    fn analyze_component_module_should_lower_dynamic_lists_into_owned_ir() {
        let source = r#"
            import { For, Index, state } from "@naos-ui/core";

            export function Lists() {
              const rows = state([{ id: "a" }]);
              return (
                <section>
                  {rows().map((row) => <span key={row.id}>{row.id}</span>)}
                  <For each={rows()} motion="flip">
                    {(row, position) => <strong key={row.id}>{position}</strong>}
                  </For>
                  <Index each={rows()}>
                    {(row) => <em>{row().id}</em>}
                  </Index>
                </section>
              );
            }
        "#;

        let module = analyze_component_module(source, "lists.wc.tsx")
            .expect("valid list syntax should lower into the compiler IR");
        let map = module
            .template
            .children
            .iter()
            .find_map(|child| match child {
                TemplateChild::List(list) => Some(list),
                _ => None,
            });
        let for_list = module
            .template
            .children
            .iter()
            .find_map(|child| match child {
                TemplateChild::Element(element) if element.tag_name == "For" => {
                    element.children.first()
                }
                _ => None,
            });
        let index_list = module
            .template
            .children
            .iter()
            .find_map(|child| match child {
                TemplateChild::Element(element) if element.tag_name == "Index" => {
                    element.children.first()
                }
                _ => None,
            });

        assert!(matches!(
            (map, for_list, index_list),
            (
                Some(list),
                Some(TemplateChild::List(for_list)),
                Some(TemplateChild::List(index_list)),
            ) if matches!(
                &list.kind,
                TemplateListKind::ItemKeyed {
                    key: TemplateListKey::Expression(key),
                } if key == "row.id"
            ) && list.template.tag_name == "span"
                && matches!(
                    &for_list.kind,
                    TemplateListKind::ItemKeyed {
                        key: TemplateListKey::Expression(key),
                    } if key == "row.id"
                )
                && for_list.index_name == "position"
                && for_list.motion == Some(TemplateListMotion::Flip)
                && matches!(index_list.kind, TemplateListKind::IndexKeyed)
                && index_list.item_name == "row"
        ));
    }

    #[test]
    fn analyze_component_module_should_extract_function_component_model() {
        let source = r#"
            import { computed, effect, event, state, type ComponentOptions } from "@naos-ui/core";

            export const options = {
              styles: [":host { display: block; }"],
            } satisfies ComponentOptions;

            export function Counter({ label = "Count", enabled = true, step = 1 }: CounterProps = {}) {
              const count = state(0);
              const doubled = computed(() => count() * 2);
              effect(() => {
                console.log(doubled());
                return () => console.log("cleanup");
              });
              const change = event<number>("change");

              return (
                <button disabled={!enabled} onClick={() => change.emit(count())}>
                  {label}: {doubled()}
                </button>
              );
            }
        "#;

        let module = match analyze_component_module(source, "counter.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };

        assert_eq!(module.tag_name, "x-counter");
        assert_eq!(module.class_name, "CounterElement");
        assert_eq!(module.export_name.as_deref(), Some("Counter"));
        assert_eq!(module.props.len(), 3);
        assert_eq!(module.props[0].prop_name, "label");
        assert_eq!(module.props[1].attribute_name, "enabled");
        assert_eq!(module.props[2].attribute_name, "step");
        assert_eq!(module.states[0].kind, StateKind::State);
        assert_eq!(module.computed.len(), 1);
        assert_eq!(module.computed[0].local_name, "doubled");
        assert_eq!(module.effects.len(), 1);
        assert_eq!(module.options.styles, vec!["\":host { display: block; }\""]);
    }

    #[test]
    fn analyze_component_module_should_derive_prop_kinds_from_type_annotations() {
        let source = r#"
            type CardProps = {
              readonly disabled?: boolean;
              count?: number;
              title?: string;
              items?: string[];
              config?: { deep: boolean };
              tone?: "info" | "warn";
            };

            export function Card({ disabled, count, title = "Card", items = [], config, tone }: CardProps = {}) {
              return <section>{title}</section>;
            }
        "#;

        let module = match analyze_component_module(source, "card.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };

        let kinds: Vec<(&str, PropKind)> = module
            .props
            .iter()
            .map(|prop| (prop.prop_name.as_str(), prop.kind))
            .collect();
        assert_eq!(
            kinds,
            vec![
                ("disabled", PropKind::Boolean),
                ("count", PropKind::Number),
                ("title", PropKind::String),
                ("items", PropKind::Rich),
                ("config", PropKind::Rich),
                ("tone", PropKind::String),
            ]
        );
        assert_eq!(module.props[0].default_value, "false");
        assert_eq!(module.props[1].default_value, "0");
        assert_eq!(module.props[4].default_value, "undefined");
    }

    #[test]
    fn analyze_component_module_should_derive_prop_kinds_from_inline_and_interface_types() {
        let inline = r#"
            export function Flag({ active }: { active?: boolean } = {}) {
              return <span>{active}</span>;
            }
        "#;
        let module = match analyze_component_module(inline, "flag.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };
        assert_eq!(module.props[0].kind, PropKind::Boolean);

        let interface = r#"
            interface PanelProps {
              rows?: number[];
              open?: boolean;
            }

            export function Panel({ rows, open }: PanelProps = {}) {
              return <span>{open}</span>;
            }
        "#;
        let module = match analyze_component_module(interface, "panel.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };
        assert_eq!(module.props[0].kind, PropKind::Rich);
        assert_eq!(module.props[1].kind, PropKind::Boolean);
    }

    #[test]
    fn analyze_component_module_should_resolve_annotations_at_word_boundaries() {
        // `typeWidgetProps` and `WidgetPropsExtra` are identifier decoys; the
        // real declaration follows both. `readonly_value` keeps its full name,
        // and inline comments must not corrupt member types.
        let source = r#"
            const typeWidgetProps = { count: 5 };

            type WidgetPropsExtra = {
              other?: number;
            };

            type WidgetProps = {
              readonly_value?: boolean;
              readonly tone?: string; // trailing comment
              /* block */ level?: number;
            };

            export function Widget({ readonly_value, tone, level }: WidgetProps = {}) {
              return <span data-tone={tone}>{level}</span>;
            }
        "#;

        let module = match analyze_component_module(source, "widget.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };

        let kinds: Vec<(&str, PropKind)> = module
            .props
            .iter()
            .map(|prop| (prop.prop_name.as_str(), prop.kind))
            .collect();
        assert_eq!(
            kinds,
            vec![
                ("readonly_value", PropKind::Boolean),
                ("tone", PropKind::String),
                ("level", PropKind::Number),
            ]
        );
    }

    #[test]
    fn analyze_component_module_should_reject_prop_type_default_conflicts() {
        let source = r#"
            export function Broken({ count = "many" }: { count?: number } = {}) {
              return <span>{count}</span>;
            }
        "#;

        let error = analyze_component_module(source, "broken.wc.tsx")
            .expect_err("conflicting prop type and default should not compile");
        let diagnostics = error.diagnostics_with_source("broken.wc.tsx", Some(source));
        assert_eq!(diagnostics[0].code, DIAGNOSTIC_CODE_PROP_TYPE_MISMATCH);
        assert!(diagnostics[0].message.contains("count"));
    }

    #[test]
    fn analyze_component_module_should_reject_props_that_change_html_element_members() {
        for (props, name) in [
            ("{ id = 0 }: { id?: number } = {}", "id"),
            ("{ style = \"blue\" }: { style?: string } = {}", "style"),
            (
                "{ addEventListener = \"\" }: { addEventListener?: string } = {}",
                "addEventListener",
            ),
            ("{ hidden = [] }: { hidden?: string[] } = {}", "hidden"),
            // The element class's own members, which the browser calls (#329).
            (
                "{ connectedCallback = \"\" }: { connectedCallback?: string } = {}",
                "connectedCallback",
            ),
            (
                "{ attributeChangedCallback = false }: { attributeChangedCallback?: boolean } = {}",
                "attributeChangedCallback",
            ),
            (
                "{ constructor = 0 }: { constructor?: number } = {}",
                "constructor",
            ),
            ("{ formResetCallback = \"\" } = {}", "formResetCallback"),
        ] {
            let source =
                format!("export function Broken({props}) {{\n  return <span>x</span>;\n}}\n");
            let error = analyze_component_module(&source, "broken.wc.tsx")
                .expect_err("a prop that changes an HTMLElement member should not compile");
            let diagnostics = error.diagnostics_with_source("broken.wc.tsx", Some(&source));
            assert_eq!(diagnostics[0].code, DIAGNOSTIC_CODE_PROP_NAME_CONFLICT);
            assert!(
                diagnostics[0].message.contains(&format!("`{name}`")),
                "{}",
                diagnostics[0].message
            );
        }
    }

    #[test]
    fn analyze_component_module_should_keep_props_the_html_element_member_accepts() {
        let source = r#"
            export function Card({ title = "", hidden = false, label = "" }: {
              title?: string; hidden?: boolean; label?: string
            } = {}) {
              return <span>{title}{label}</span>;
            }
        "#;

        let module = match analyze_component_module(source, "card.wc.tsx") {
            Ok(module) => module,
            Err(error) => panic!("analysis failed: {error}"),
        };
        let names: Vec<&str> = module
            .props
            .iter()
            .map(|prop| prop.prop_name.as_str())
            .collect();
        assert_eq!(names, vec!["title", "hidden", "label"]);
    }

    #[test]
    fn html_element_members_should_be_sorted_for_binary_search() {
        assert!(
            dom_members::HTML_ELEMENT_MEMBERS
                .windows(2)
                .all(|pair| matches!(pair, [left, right] if left.0 < right.0))
        );
    }

    #[test]
    fn prop_defaults_should_be_evaluated_per_instance_unless_they_are_literals() {
        let source = r#"
            let nextId = 1;
            const inf = 4;
            export function Defaults({
              text = "it's \"quoted\"",
              joined = "a" + "b",
              negative = -1.5,
              turned = -inf,
              start = nextId,
              flag = true,
              empty,
            }: {
              text?: string; joined?: string; negative?: number; turned?: number;
              start?: number; flag?: boolean; empty?: string[];
            } = {}) {
              return <p title={text + joined}>{negative + turned + start}{String(flag)}{empty?.length}</p>;
            }
        "#;
        let code = transform_component_module(source, "defaults.wc.tsx")
            .expect("defaults should compile")
            .code;
        // The spec holds the defaults as they are when the module loads.
        for default in [
            "    text: \"it's \\\"quoted\\\"\",\n",
            "    joined: (\"a\" + \"b\"),\n",
            "    negative: -1.5,\n",
            "    turned: -inf,\n",
            "    start: nextId,\n",
            "    flag: true,\n",
            "    empty: undefined,\n",
        ] {
            assert_contains(&code, default);
        }
        // Instances, and attributes that restore a default, evaluate all but
        // literals anew.
        assert_contains(
            &code,
            "#props = { ...__naosComponentSpec.defaults, joined: (\"a\" + \"b\"), turned: -inf, start: nextId };",
        );
        assert_contains(
            &code,
            "}, [__naosStringProp, () => __naosStringProp(() => ((\"a\" + \"b\"))), __naosNumberProp, () => __naosNumberProp(() => (-inf)), () => __naosNumberProp(() => (nextId)), __naosBooleanProp, __naosRichProp]);",
        );
    }

    #[test]
    fn variables_with_the_prefix_of_generated_names_should_be_rejected() {
        for (statement, value) in [
            ("const __naosEl = 42;", "1"),
            ("const __na\\u006fsEl = 42;", "1"),
            ("function __naosListItems() { return 1; }", "1"),
            ("import { card as __naosCard } from \"./card\";", "1"),
            ("const read = (__naos_v0: number) => __naos_v0;", "1"),
            ("", "__naosDev"),
        ] {
            let source =
                format!("{statement}\nexport function Demo() {{ return <p>{{{value}}}</p>; }}");
            let error = transform_component_module(&source, "demo.wc.tsx")
                .expect_err("a reserved name should be rejected");
            let diagnostic = &error.diagnostics("demo.wc.tsx")[0];
            assert_eq!(diagnostic.code, "NAOS_RESERVED_NAME", "{source}");
            assert_contains(&diagnostic.message, "`__naos");
            assert!(diagnostic.span.is_some(), "{source}");
        }
    }

    #[test]
    fn names_and_text_that_only_contain_the_generated_prefix_should_stay_as_written() {
        let source = r#"
            import { event } from "@naos-ui/core";
            import { __naosCard as card } from "./card";
            const foo__naosBar = { __naosKey: "__naos text" };
            export function Sample__naosCard({ foo__naosProp = "x" }: { foo__naosProp?: string } = {}) {
              const changed = event<number>("__naos-change");
              return (
                <button data-__naos={foo__naosProp} onClick={() => changed.emit(foo__naosBar.__naosKey.length)}>
                  &#95;_naos &#111; {card}
                </button>
              );
            }
        "#;
        let result = transform_component_module(source, "sample.wc.tsx")
            .expect("names that only contain the prefix should compile");
        for expected in [
            "import { __naosCard as card } from \"./card\";",
            "const foo__naosBar = { __naosKey: \"__naos text\" };",
            "class Sample__naosCard",
            "\"__naos-change\"",
            "\"data-__naos\"",
            "\"__naos o \"",
        ] {
            assert_contains(&result.code, expected);
        }
        assert_eq!(result.props[0].local_name, "foo__naosProp");
    }

    #[test]
    fn nested_custom_elements_should_be_created_in_document_order() {
        let source = r##"
            export function Nest() {
              return (
                <x-outer class="a">
                  <p><x-inner onClick={() => {}}><b>text</b></x-inner></p>
                  <svg><use xlink:href="#a" id="i" /></svg>
                </x-outer>
              );
            }
        "##;
        let code = transform_component_module(source, "nest.wc.tsx")
            .expect("nested custom elements should compile")
            .code;
        // Only the element that holds another custom element needs the helper,
        // and a function delays that one until the parent exists.
        assert_contains(&code, "__naosFill(\n");
        assert_eq!(code.matches("() => __naosEl(").count(), 1, "{code}");
        assert_contains(&code, "  0, \"id\", \"i\"\n");
        assert_eq!(code.matches("__naosFill(").count(), 1, "{code}");
        assert_contains(&code, "__naosEl(\"x-outer\", [\"class\", \"a\"]),");
    }

    #[test]
    fn row_handlers_should_keep_the_row_for_escaped_names_and_eval() {
        for body in ["r\\u006fw.name", "eval(\"ro\" + \"w.name\")"] {
            let source = format!(
                "import {{ For, state }} from \"@naos-ui/core\";
                export function Demo() {{
                  const rows = state([{{ id: 1, name: \"a\" }}]);
                  return <ul><For each={{rows()}}>{{(row) => (
                    <li key={{row.id}} onClick={{() => globalThis.seen = {body}}}>Go</li>
                  )}}</For></ul>;
                }}"
            );
            let code = transform_component_module(&source, "demo.wc.tsx")
                .expect("the row handler should compile")
                .code;
            assert_contains(&code, "const row = node1Record.value;");
        }
    }

    #[test]
    fn generated_rich_props_should_stay_property_only() {
        let source = r#"
            type ListProps = {
              items?: string[];
              dense?: boolean;
            };

            export function List({ items = [], dense }: ListProps = {}) {
              return <ul data-dense={dense}>{items.length}</ul>;
            }
        "#;

        let result = match transform_component_module(source, "list.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // Every instance gets its own default array.
        assert_contains(
            &result.code,
            "#props = { ...__naosComponentSpec.defaults, items: [] };",
        );
        assert_contains(&result.code, "}, [__naosRichProp, __naosBooleanProp]);");
        assert!(!result.code.contains("\"items\""));

        let props: Vec<(&str, PropKind)> = result
            .props
            .iter()
            .map(|prop| (prop.prop_name.as_str(), prop.kind))
            .collect();
        assert_eq!(
            props,
            vec![("items", PropKind::Rich), ("dense", PropKind::Boolean)]
        );
        assert!(result.events.is_empty());
    }

    #[test]
    fn transform_component_module_should_lower_braced_form_actions() {
        let source = r#"
            import { saveNote } from "./note-actions.js";

            export function NoteForm() {
              return (
                <form action={saveNote}>
                  <input name="note" required />
                  <button>Save</button>
                </form>
              );
            }
        "#;

        let result = match transform_component_module(source, "note-form.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(
            &result.code,
            "import { saveNote } from \"./note-actions.js\";",
        );
        assert_contains(&result.code, "FormAction = (saveNote);");
        assert_contains(&result.code, "typeof node0FormAction === \"string\"");
        assert_contains(
            &result.code,
            "node0FormAction[Symbol.for(\"naos.form.action\")] === true",
        );
        assert_contains(&result.code, "    initFormActions() {");
        assert_contains(
            &result.code,
            "__naosRegisterFormEnhancement(this[__naosKernel], () => node0FormAction.enhance(this.#node0));",
        );
        assert_contains(
            &result.code,
            "requires a string URL or a Naos form action object",
        );

        let static_source = r#"
            export function PlainForm() {
              return (
                <form action="/api/save" method="post">
                  <button>Save</button>
                </form>
              );
            }
        "#;
        let static_result = match transform_component_module(static_source, "plain-form.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        assert_contains(
            &static_result.code,
            "[\"action\", \"/api/save\", \"method\", \"post\"]",
        );
        assert!(!static_result.code.contains("naos.form.action"));
    }

    #[test]
    fn analyze_component_module_should_reject_removed_component_api() {
        let source = r#"
            import { component } from "@naos-ui/core";

            export default component("x-counter", () => {
              return <button>Count</button>;
            });
        "#;

        let error = analyze_component_module(source, "counter.wc.tsx")
            .expect_err("component() should be rejected");

        assert!(error.to_string().contains("component() was removed"));
    }

    #[test]
    fn analyze_component_module_should_reject_removed_signal_api() {
        let source = r#"
            import { signal } from "@naos-ui/core";

            export function Counter() {
              const count = signal(0);
              return <button>{count()}</button>;
            }
        "#;

        let error = analyze_component_module(source, "counter.wc.tsx")
            .expect_err("signal() should be rejected");

        assert!(error.to_string().contains("signal() was removed"));
    }

    #[test]
    fn analyze_component_module_should_reject_removed_host_alias() {
        let source = r#"
            import { effect, useHost } from "@naos-ui/core";

            export function Counter() {
              effect(() => {
                useHost().update();
              });
              return <button>Count</button>;
            }
        "#;

        let error = analyze_component_module(source, "counter.wc.tsx")
            .expect_err("useHost() should be rejected");

        assert!(error.to_string().contains("useHost() was removed"));
    }

    #[test]
    fn analyze_component_module_should_reject_removed_prop_api() {
        let source = r#"
            import { prop } from "@naos-ui/core";

            export function Counter() {
              const label = prop.string("label", "Count");
              return <button>{label()}</button>;
            }
        "#;

        let error = analyze_component_module(source, "counter.wc.tsx")
            .expect_err("prop.*() should be rejected");

        assert!(
            error
                .to_string()
                .contains("prop.*() and prop() were removed")
        );
    }

    #[test]
    fn analyze_component_module_should_ignore_removed_api_names_in_comments_and_strings() {
        let source = r#"
            import { effect, state } from "@naos-ui/core";

            export function Counter({ message = "component() signal() useHost() prop.value() export const options" }) {
              const count = state(0);
              effect(() => {
                const myprop = { value: () => "safe" };
                myprop.value();
              });
              // component(); signal(); useHost(); prop.value(); export const options = { styles: [] };
              return <button title={message}>{count()}</button>;
            }
        "#;

        let module = analyze_component_module(source, "counter.wc.tsx")
            .expect("removed API names in non-code positions must not fail analysis");

        assert_eq!(module.template.tag_name, "button");
    }

    #[test]
    fn analyze_component_module_should_reject_public_shadow_option() {
        let source = r#"
            import { state, type ComponentOptions } from "@naos-ui/core";

            export const options = {
              shadow: false,
            } satisfies ComponentOptions;

            export function Counter() {
              const count = state(0);
              return <button>{count()}</button>;
            }
        "#;

        let error = analyze_component_module(source, "counter.wc.tsx")
            .expect_err("shadow should not be a public component option");

        assert!(
            error
                .to_string()
                .contains("Component options only support `styles`")
        );
    }

    #[test]
    fn explicit_registration_and_focus_delegation_apply_to_client_and_dsd() {
        let source = r#"
          export const options = { define: false, delegatesFocus: true };
          export function Field() { return <input />; }
        "#;
        let result = transform_component_module(source, "field.wc.tsx").expect("compile field");
        assert!(!result.define);
        assert!(!result.code.contains("__naosDefineComponent(\""));
        assert!(result.code.contains("delegatesFocus: true"));
        assert!(
            result
                .code
                .contains("__naosCreateKernel(this, FieldElement.#kernelSpec);")
        );
        let dsd = render_declarative_shadow_dom_module(source, "field.wc.tsx", None)
            .expect("prerender field");
        assert!(
            dsd.template_html
                .contains("<template shadowrootmode=\"open\" shadowrootdelegatesfocus>")
        );
    }

    #[test]
    fn native_templates_and_svg_preserve_their_dom_context() {
        let source = r#"export function Indicator() {
            return <div><template><svg><path d="M1 1"/><foreignObject><p>Text</p></foreignObject></svg></template><button /></div>;
        }"#;
        let result = transform_component_module(source, "indicator.wc.tsx")
            .expect("compile the SVG indicator");
        assert_contains(
            &result.code,
            "__naosFillContent(\n            __naosEl(\"template\"),\n            __naosSvgEl(\n",
        );
        for tag in ["path", "foreignObject"] {
            assert!(result.code.contains(&format!("__naosSvgEl(\"{tag}\"")));
        }
        for tag in ["p", "button"] {
            assert!(result.code.contains(&format!("__naosEl(\"{tag}\"")));
        }
    }

    #[test]
    fn transform_component_module_should_generate_custom_element() {
        let source = r#"
            import { event, state } from "@naos-ui/core";

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const change = event<number>("change");

              return (
                <button
                  part="button"
                  data-count={count()}
                  onClick={() => {
                    count.set(count() + 1);
                    change.emit(count());
                  }}
                >
                  {label}: {count()}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "counter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.has_changed);
        let source_map = result.map.as_ref().expect("source map should be emitted");
        assert_eq!(source_map.version, 3);
        assert_eq!(source_map.sources, vec!["counter.wc.tsx"]);
        assert_eq!(source_map.sources_content, vec![source.to_owned()]);
        assert!(
            source_map
                .mappings
                .split(';')
                .any(|segment| segment != "AAAA"),
            "source maps should contain authored-line mappings"
        );
        assert!(
            source_map
                .mappings
                .split(';')
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                > 1,
            "source maps should not point every generated line at one source location"
        );
        assert!(
            result
                .code
                .contains("class CounterElement extends __naosElementBase()")
        );
        assert!(result.code.contains(
            "__naosDefineComponent(\"x-counter\", CounterElement, { packageName: \"@naos-ui/test\", packageVersion: \"1.0.0\" });"
        ));
        assert!(
            result
                .code
                .contains("defineComponent as __naosDefineComponent")
        );
        assert!(
            result
                .code
                .contains("__naosCreateKernel(this, CounterElement.#kernelSpec, this.#props);")
        );
        assert!(result.code.contains("static #kernelSpec = {"));
        assert_contains(&result.code, "__naosSetupLifecycle(CounterElement");
        assert!(
            result
                .code
                .contains("#emit0(detail) { __naosDispatchEmitter(this, \"change\", detail); }")
        );
        assert!(result.code.contains("this.#text0.data"));
    }

    #[test]
    fn transform_component_module_should_reuse_declarative_shadow_roots() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Counter() {
              const count = state(0);

              return (
                <button onClick={() => count.set(count() + 1)}>
                  {count()}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "counter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("#kernelSpec);"));
        // `shadow: true` is the runtime default.
        assert!(!result.code.contains("shadow: "));
        assert!(result.code.contains("    hydrate(__naosInstance) {"));
        assert!(result.code.contains(
            "[this.#node0, this.#text0] = __naosHydrationNodes(__naosInstance.root, \"0 text0\");"
        ));
        assert!(result.code.contains("remount: "));
    }

    #[test]
    fn transform_component_module_should_generate_function_component_element() {
        let source = r#"
            import { event, state } from "@naos-ui/core";

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const change = event<number>("change");

              return (
                <button
                  part="button"
                  onClick={() => {
                    count.set(count() + 1);
                    change.emit(count());
                  }}
                >
                  {label}: {count()}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "counter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("class CounterElement extends __naosElementBase()")
        );
        assert!(
            result
                .code
                .contains("__naosDefineComponent(\"x-counter\", CounterElement, { packageName: ")
        );
        assert!(result.code.contains("this.#props.label"));
        assert!(
            result
                .code
                .contains("export { CounterElement as Counter };")
        );
    }

    #[test]
    fn transform_component_module_should_generate_state_computed_and_effects() {
        let source = r#"
            import { computed, effect, event, state } from "@naos-ui/core";

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const doubled = computed(() => count() * 2);
              const change = event<number>("change");

              effect(() => {
                document.body.dataset.lastEffect = String(doubled());
                return () => {
                  document.body.dataset.cleaned = "true";
                };
              });

              return (
                <button
                  data-count={doubled()}
                  onClick={() => {
                    count.update((value) => value + 1);
                    change.emit(doubled());
                  }}
                >
                  {label}: {doubled()}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "counter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("runEffect as __naosRunEffect"));
        assert!(!result.code.contains("#computedCache"));
        assert!(!result.code.contains("kernel.computed ="));
        assert!(result.code.contains("#c0() {"));
        assert!(result.code.contains("this.#cv0 = (this.#s0 * 2);"));
        assert!(result.code.contains("__k.cValid |= 1;"));
        assert!(result.code.contains("    effects(__naosInstance, dirty) {"));
        assert!(result.code.contains("#setS0(v) {"));
        assert!(result.code.contains("#updateS0(fn) {"));
        assert!(
            result
                .code
                .contains("if (dirty & 2) __naosRunEffect(__naosInstance, 0, null, null, () => {")
        );
        assert!(result.code.contains("document.body.dataset.lastEffect"));
        assert!(!result.code.contains("#flushSync()"));
        assert!(
            result
                .code
                .contains("#emit0(detail) { __naosDispatchEmitter(this, \"change\", detail); }")
        );
    }

    #[test]
    fn transform_component_module_should_keep_unknown_reactive_reads_broad() {
        let source = r#"
            import { effect, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);

              effect(() => {
                observeExternalRead();
              });

              return <button>{count()}</button>;
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("\n      __naosRunEffect(__naosInstance, 0, null, null, () => {")
        );
        assert!(!result.code.contains("if (!(dirty === -1")); // no early return past a broad effect
        assert!(result.code.contains("if (dirty & 1) {"));
    }

    #[test]
    fn transform_component_module_should_ignore_comments_and_strings_in_dependency_detection() {
        let source = r#"
            import { computed, effect, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);
              const label = computed(() => `Count ${count()}`);

              effect(() => {
                console.info("observeExternalRead() count() label()");
                // observeExternalRead();
                /* anotherExternalRead(); */
                document.body.dataset.label = `${label()}`;
              });

              return <button title={`literal count() ${label()}`}>{label()}</button>;
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(!generated_update_method(&result.code).contains("\n    {\n"));
        assert!(
            result
                .code
                .contains("if (dirty & 1) __naosRunEffect(__naosInstance, 0, null, null, () => {")
        );
    }

    #[test]
    fn transform_component_module_should_track_effect_reads_after_a_leading_statement_with_cleanup()
    {
        let source = r#"
            import { effect, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);
              const other = state(0);

              effect(() => {
                count();
                const seen = other();
                return () => seen;
              });

              return <button>{count()}</button>;
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("if (dirty & 3) __naosRunEffect(__naosInstance, 0, null, null, () => {")
        );
    }

    #[test]
    fn transform_component_module_should_keep_host_reads_dependency_neutral() {
        let source = r#"
            import { effect, host, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);

              effect(() => {
                host().element.dataset.count = String(count());
              });

              return <button>{count()}</button>;
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(!generated_update_method(&result.code).contains("\n    {\n"));
        assert!(
            result
                .code
                .contains("if (dirty & 1) __naosRunEffect(__naosInstance, 0, null, null, () => {")
        );
    }

    #[test]
    fn transform_component_module_should_skip_comments_between_reactive_accessor_and_call() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);

              return <button>{count /* stable accessor */ ()}</button>;
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("if (dirty & 1)"));
    }

    #[test]
    fn transform_component_module_should_generate_lifecycle_callbacks() {
        let source = r#"
            import { onConnected, onDisconnected, state } from "@naos-ui/core";

            export function LifecycleProbe() {
              const status = state("idle");

              onConnected(() => {
                status.set("connected");
              });
              onDisconnected(() => {
                status.set("disconnected");
              });

              return <span data-status={status()} />;
            }
        "#;

        let result = match transform_component_module(source, "lifecycle-probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(&result.code, "__naosSetupLifecycle(");
        assert!(!result.code.contains("#createBindings()"));
        assert!(result.code.contains("this.#setS0(\"connected\");"));
        assert!(result.code.contains("this.#setS0(\"disconnected\");"));
    }

    #[test]
    fn transform_component_module_should_isolate_each_of_several_lifecycle_callbacks() {
        let source = r#"
            import { onConnected, onDisconnected } from "@naos-ui/core";

            export function SeveralCallbacks() {
              onConnected(() => console.log("first"));
              onConnected(() => console.log("second"));
              onDisconnected(() => console.log("gone"));

              return <span />;
            }
        "#;

        let result = match transform_component_module(source, "several-callbacks.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        let isolated = "__naosRunCallback(this[__naosKernel], () => (";

        assert!(result.code.contains("runCallback as __naosRunCallback"));
        // Two connected callbacks are isolated; the single disconnected one is
        // already isolated by the runtime.
        assert_eq!(result.code.matches(isolated).count(), 2);
    }

    #[test]
    fn transform_component_module_should_generate_element_refs() {
        let source = r#"
            import { onConnected, state } from "@naos-ui/core";

            export function RefProbe() {
              let button: HTMLButtonElement | null = null;
              const count = state(0);

              onConnected(() => {
                button?.setAttribute("data-connected", "true");
              });

              return (
                <section>
                  <button
                    ref={button}
                    data-count={count()}
                    onClick={() => {
                      button?.focus();
                      count.set(count() + 1);
                    }}
                  >
                    Clicks {count()}
                  </button>
                  <span ref={(element) => element.setAttribute("data-ref", "callback")} />
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "ref-probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(&result.code, "#refs = {};");
        assert_contains(&result.code, "this.#refs.button = this.#node1;");
        assert_contains(&result.code, "    wire() {");
        assert_contains(
            &result.code,
            "((element) => element.setAttribute(\"data-ref\", \"callback\"))(this.#node2);",
        );
        assert_not_contains(&result.code, "#createBindings()");
        assert_contains(
            &result.code,
            "(this.#refs.button ?? null)?.setAttribute(\"data-connected\", \"true\");",
        );
        assert_contains(&result.code, "(this.#refs.button ?? null)?.focus();");
        assert_contains(&result.code, "this.#node1");
        assert_not_contains(&result.code, "\"ref\",");
        assert_not_contains(&result.code, "this.#shouldUpdate([\"button\"]");
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_omit_element_refs() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function RefProbe() {
              let button: HTMLButtonElement | null = null;
              const count = state(0);

              return (
                <button
                  ref={button}
                  data-count={count()}
                  onClick={() => button?.focus()}
                >
                  {count()}
                </button>
              );
            }
        "#;

        let result = match render_declarative_shadow_dom_module(source, "ref-probe.wc.tsx", None) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert_contains(&result.template_html, "data-count=\"0\"");
        assert_contains(&result.template_html, ">0<");
        assert_not_contains(&result.template_html, "ref=");
        assert_not_contains(&result.template_html, "button?.focus");
        assert_not_contains(&result.template_html, "onClick");
    }

    #[test]
    fn transform_component_module_should_reject_ref_binding_name_conflicts() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function RefConflict() {
              const count = state(0);

              return <button ref={count}>{count()}</button>;
            }
        "#;

        let error = transform_component_module(source, "ref-conflict.wc.tsx")
            .expect_err("conflicting ref binding should be rejected");

        assert!(error.to_string().contains("conflicts"));
        assert!(error.to_string().contains("count"));
    }

    #[test]
    fn transform_component_module_should_emit_callback_refs_after_keyed_row_insertion() {
        let source = r#"
            import { For, state } from "@naos-ui/core";
            export function RefList() {
              const items = state([]);
              const selected = state("");
              const isSelected = (id: string) => selected() === id;
              return <ul><For each={items()}>{(item) => (
                <li key={item.id} ref={isSelected(item.id) ? item.bind : undefined}>
                  <span ref={(node) => item.observe(node)} />
                </li>
              )}</For></ul>;
            }
        "#;
        let result = match transform_component_module(source, "ref-list.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        let (before, after) = result
            .code
            .split_once("__naosReconcileKeyedList(this.")
            .expect("generated list reconciliation");
        // Row refs are created once per record and released via the reconciler's
        // dispose callback when rows drop; live refs run after reconciliation.
        assert_eq!(result.code.matches("__naosCreateRowRef(this[").count(), 2);
        assert_contains(after, "node1StaleRecord.r0(); node1StaleRecord.r1();");
        assert_contains(before, "if (dirty & 3) {");
        assert_contains(
            after,
            "node1Record.r0(this.#k0(item.id) ? item.bind : undefined)",
        );
        assert_contains(after, "node1Record.r1((node) => item.observe(node))");
    }

    #[test]
    fn transform_component_module_should_reject_scalar_refs_inside_dynamic_list_rows() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function RefList() {
              let row: HTMLButtonElement | null = null;
              const items = state(["A", "B"]);

              return (
                <ul>
                  {items().map((item) => (
                    <li key={item} ref={row}>{item}</li>
                  ))}
                </ul>
              );
            }
        "#;

        let error = transform_component_module(source, "ref-list.wc.tsx")
            .expect_err("a scalar element ref cannot represent multiple rows");

        assert!(error.to_string().contains("ref"));
        assert!(error.to_string().contains("dynamic list row"));
    }

    #[test]
    fn transform_component_module_should_initialize_state_from_props_in_instance_context() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Snapshot({
              checked = false,
              label = "Ready",
              step = 1,
            }: SnapshotProps = {}) {
              const selected = state(checked);
              const text = state(label);
              const count = state(step);

              return (
                <button
                  aria-pressed={selected()}
                  data-count={count()}
                  data-label={label}
                  data-step={step}
                >
                  {text()}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "snapshot.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("#s0;"));
        assert!(result.code.contains("#s1;"));
        assert!(result.code.contains("#s2;"));
        assert!(result.code.contains("this.#s0 = this.#props.checked;"));
        assert!(result.code.contains("this.#s1 = this.#props.label;"));
        assert!(result.code.contains("this.#s2 = this.#props.step;"));
        assert!(!result.code.contains("#state = {"));

        assert_eq!(
            occurrence_count(&result.code, "    initState() {"),
            1,
            "state setup should be owned by the kernel mount path"
        );

        // The runtime installs the reactions, so the class has none.
        assert_not_contains(&result.code, "Callback(");
        assert_contains(
            &result.code,
            "    checked: false,\n    label: \"Ready\",\n    step: 1,\n  },\n}, [__naosBooleanProp, __naosStringProp, __naosNumberProp]);",
        );

        assert_not_contains(&result.code, "#createBindings()");
        // Props: checked=1, label=2, step=4; States: selected=8, text=16, count=32.
        assert_contains(&result.code, "if (dirty & 2)");
        assert_contains(&result.code, "if (dirty & 4)");
        assert_contains(&result.code, "if (dirty & 32)");
        assert_contains(&result.code, "if (dirty & 8)");
        assert_contains(&result.code, "if (dirty & 16)");
    }

    #[test]
    fn component_local_factory_requires_an_explicit_lifetime() {
        let source = r#"
            import { createTypeahead } from "@ui-sdk/core";
            export function Search() {
              const search = createTypeahead();
              return (<button onClick={() => search.reset()}>Search</button>);
            }
        "#;
        let error = transform_component_module(source, "search.wc.tsx")
            .expect_err("unsupported local factory should report a diagnostic");
        assert!(
            error
                .to_string()
                .contains("Component-local factory result `search`")
        );
        assert!(error.to_string().contains("state()"));
    }

    #[test]
    fn keyed_list_item_named_index_does_not_collide_with_implicit_index() {
        let source = r#"
            import { state } from "@naos-ui/core";
            export function List() {
              const items = state([1, 2]);
              return (<div>{items().map((index) => <span key={String(index)}>{index}</span>)}</div>);
            }
        "#;
        let result = transform_component_module(source, "list.wc.tsx")
            .expect("list with an item named index should compile");
        // The unused implicit index is not declared at all.
        assert_not_contains(&result.code, "const __naosUnusedIndex");
        assert_contains(&result.code, "__naosChildText(index)");
        assert!(!result.code.contains("const index = node1Index;"));
    }

    #[test]
    fn transform_component_module_should_generate_form_associated_control_helpers() {
        let source = r#"
            import { formControl, state } from "@naos-ui/core";

            export function Check({
              checked = false,
              disabled = false,
              value = "on",
            }: CheckProps = {}) {
              const selected = state(checked);
              const form = formControl({
                value: () => selected() ? value : null,
                reset: () => {
                  selected.set(checked);
                },
                disabled,
              });
              void form;

              return (
                <button
                  disabled={disabled}
                  aria-pressed={selected()}
                  onClick={() => selected.update((current) => !current)}
                >
                  {value}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "check.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("static #kernelSpec = __naosDefineForm(this, {")
        );
        assert!(result.code.contains("formValue(__naosInternals, dirty) {"));
        assert!(
            result
                .code
                .contains("__naosInternals.setFormValue(this.#s0 ? this.#props.value : null);")
        );
        assert!(result.code.contains("    reset() {"));
        assert!(result.code.contains("this.#setS0(this.#props.checked);"));
        assert!(result.code.contains("    formDisabled(disabled) {"));
        assert!(result.code.contains("this.#formDisabled = disabled;"));
        assert!(
            result
                .code
                .contains("(this.#props.disabled || this.#formDisabled)")
        );
        assert!(!result.code.contains("this.disabled = disabled;"));
    }

    #[test]
    fn form_value_models_reserve_only_the_declared_property_pair() {
        let source = r#"import { formControl } from "@naos-ui/core";
            export function Field({ value = "" }) {
                const form = formControl({ model: "checked", value: () => value });
                return <input />;
            }"#;
        let result = transform_component_module(source, "field.wc.tsx").expect("checked model");
        assert_eq!(result.form_model.as_deref(), Some("checked"));
        assert!(result.code.contains("  }, __naosCheckedModel);"));
        for invalid in [
            source.replace("checked", "value"),
            source.replace("checked", "unknown"),
        ] {
            assert!(transform_component_module(&invalid, "field.wc.tsx").is_err());
        }
    }

    #[test]
    fn form_control_reserves_its_native_host_members_only_on_form_controls() {
        let source = r#"
          import { formControl } from "@naos-ui/core";
          export function Field({ validity = "" }) {
            const form = formControl({ value: () => validity });
            return <span>{validity}</span>;
          }"#;
        let error = transform_component_module(source, "field.wc.tsx")
            .expect_err("native accessor collision");
        assert!(error.to_string().contains("Prop `validity` conflicts"));
        let diagnostics = error.diagnostics_with_source("field.wc.tsx", Some(source));
        assert_eq!(diagnostics[0].code, DIAGNOSTIC_CODE_PROP_NAME_CONFLICT);
        assert!(diagnostics[0].loc.is_some(), "{:?}", diagnostics[0]);
        let plain = source.replace("const form = formControl({ value: () => validity });", "");
        assert!(
            !transform_component_module(&plain, "field.wc.tsx")
                .expect("plain element")
                .form_associated
        );
    }

    #[test]
    fn form_control_rejects_a_second_call_that_would_not_be_kept() {
        let source = r#"
          import { formControl } from "@naos-ui/core";
          export function Field({ value = "" }) {
            const form = formControl({ value: () => value });
            const other = formControl({ value: () => "other" });
            return <button onClick={() => { other.sync() }}>{value}</button>;
          }"#;
        let error =
            transform_component_module(source, "field.wc.tsx").expect_err("second form control");
        let diagnostic = &error.diagnostics_with_source("field.wc.tsx", Some(source))[0];
        assert_eq!(diagnostic.code, "NAOS_UNSUPPORTED_SETUP_STATEMENT");
        assert!(
            diagnostic.message.contains("only once, so `other`"),
            "{}",
            diagnostic.message
        );
        assert_eq!(diagnostic.loc.as_ref().map(|loc| loc.start_line), Some(5));
    }

    #[test]
    fn form_control_disabled_takes_a_boolean_prop_and_nothing_else() {
        let source = |disabled: &str| {
            format!(
                r#"
          import {{ formControl, state }} from "@naos-ui/core";
          type Name = string;
          type Props = {{ disabled?: boolean; name?: string; label?: Name }};
          export function Field({{ disabled: off = false, name = "", label = "" }}: Props) {{
            const busy = state(false);
            const form = formControl({{ value: () => name, disabled: {disabled} }});
            return <input disabled={{off || busy()}} />;
          }}"#
            )
        };
        for prop in ["off", "(off)", "off as boolean", "off!"] {
            let code = transform_component_module(&source(prop), "field.wc.tsx")
                .unwrap_or_else(|error| panic!("`{prop}`: {error}"))
                .code;
            assert!(
                code.contains("formDisabled(disabled)"),
                "`{prop}` follows the fieldset"
            );
        }
        for expression in [
            "off || busy()",
            "!!off",
            "busy()",
            "true",
            "name",
            "label",
            "missing",
        ] {
            let source = source(expression);
            let error = transform_component_module(&source, "field.wc.tsx")
                .expect_err(&format!("`{expression}` has no effect"));
            let diagnostic = &error.diagnostics_with_source("field.wc.tsx", Some(&source))[0];
            assert!(
                diagnostic
                    .message
                    .contains("`disabled` must be a boolean prop"),
                "{}",
                diagnostic.message
            );
            let span = diagnostic.span.expect("span of the option value");
            assert_eq!(&source[span.start..span.end], expression);
        }
    }

    /// The compiler cannot resolve these types, so the props stay
    /// property-only. A disabled fieldset turns them on all the same.
    #[test]
    fn form_control_disabled_takes_a_prop_whose_type_does_not_resolve() {
        let alias = "type Flag = boolean;";
        for (types, props) in [
            (alias, "{ disabled = false }: { disabled?: Flag }"),
            (alias, "{ disabled }: { disabled?: Flag }"),
            (
                "type Flag = boolean; interface Props { disabled?: Flag }",
                "{ disabled = false }: Props",
            ),
            (
                "type Flag = boolean; interface Base { disabled?: Flag } interface Props extends Base {}",
                "{ disabled = false }: Props",
            ),
            (
                "type Flag = boolean; type Props = { name?: string } & { disabled?: Flag }",
                "{ disabled = false }: Props",
            ),
            (
                "type Base = { disabled?: boolean }; type Props = Pick<Base, \"disabled\">",
                "{ disabled = false }: Props",
            ),
            (
                "type Base = { disabled?: boolean; name?: string }; type Props = Omit<Base, \"name\">",
                "{ disabled }: Props",
            ),
            (
                "import type { Flag } from \"./types\";",
                "{ disabled = false }: { disabled?: Flag }",
            ),
            (
                "import type { Props } from \"./types\";",
                "{ disabled = false }: Props",
            ),
            (
                "import type { Props } from \"./types\";",
                "{ disabled }: Props",
            ),
        ] {
            let source = format!(
                r#"
          import {{ formControl }} from "@naos-ui/core";
          {types}
          export function Field({props}) {{
            const form = formControl({{ value: () => "", disabled }});
            return <button disabled={{disabled}} />;
          }}"#
            );
            let code = transform_component_module(&source, "field.wc.tsx")
                .unwrap_or_else(|error| panic!("{types} {props}: {error}"))
                .code;
            assert!(
                code.contains("formDisabled(disabled) { this.#formDisabled = disabled; }")
                    && code.contains("(this.#props.disabled || this.#formDisabled)"),
                "{types} {props}: {code}"
            );
        }
    }

    #[test]
    fn setup_helpers_are_rejected_where_the_compiler_would_not_lower_them() {
        let source = |setup: &str, handler: &str, text: &str| {
            format!(
                r#"
          import {{ computed, effect, event, formControl, inspect, onConnected, onDisconnected, state as createState, state }} from "@naos-ui/core";
          const api = {{ formControl: (options) => options }};
          export function Field({{ value = "" }}: {{ value?: string }}) {{
            {setup}
            return <button onClick={{(event) => {{ {handler} }}}}>{{{text}}}</button>;
          }}"#
            )
        };
        let control = "formControl({ value: () => \"\" })";
        for (setup, handler, text, name) in [
            (
                format!("const form = {control}; const other = state({control});"),
                "",
                "value",
                "formControl",
            ),
            (
                "const form = formControl({ value: () => String(formControl({ value: () => value })) });".to_owned(),
                "",
                "value",
                "formControl",
            ),
            (
                format!("const form = {control};"),
                "formControl({ value: () => value })",
                "value",
                "formControl",
            ),
            (format!("effect(() => {{ {control} }});"), "", "value", "formControl"),
            ("const late = state(formControl);".to_owned(), "", "value", "formControl"),
            (String::new(), "", "state(1)()", "state"),
            (String::new(), "createState(1)", "value", "createState"),
            (String::new(), "computed(() => 1)", "value", "computed"),
            (String::new(), "effect(() => {})", "value", "effect"),
            (String::new(), "inspect(value)", "value", "inspect"),
            ("effect(() => { onConnected(() => {}) });".to_owned(), "", "value", "onConnected"),
            ("effect(() => { onDisconnected(() => {}) });".to_owned(), "", "value", "onDisconnected"),
            ("effect(() => { event(\"done\").emit() });".to_owned(), "", "value", "event"),
        ] {
            let source = source(&setup, handler, text);
            let error = transform_component_module(&source, "field.wc.tsx")
                .err()
                .unwrap_or_else(|| panic!("{setup} {handler} {text} is not kept"));
            let diagnostic = &error.diagnostics_with_source("field.wc.tsx", Some(&source))[0];
            assert_eq!(diagnostic.code, "NAOS_UNSUPPORTED_SETUP_STATEMENT");
            assert!(
                diagnostic
                    .message
                    .starts_with(&format!("`{name}` from @naos-ui/core only works directly")),
                "{}",
                diagnostic.message
            );
            let span = diagnostic.span.expect("span of the helper");
            assert_eq!(&source[span.start..span.end], name);
        }
        // Other things with the same names are the author's own.
        for (setup, handler) in [
            (
                "const change = event(\"change\");",
                "event.preventDefault(); change.emit()",
            ),
            (
                "",
                "const formControl = (options) => options; formControl({})",
            ),
            ("", "{ function state() {} } api.formControl({ state: 1 })"),
            ("", "[1].map((state) => state + 1)"),
            (
                "",
                "const report = function state(label = state.name) { return label }; report()",
            ),
            (
                "effect(() => { const run = (effect) => effect(); run(() => {}) });",
                "",
            ),
            (
                "const count = state<ReturnType<typeof state>>(0);",
                "count.set(1)",
            ),
        ] {
            let source = source(setup, handler, "value");
            transform_component_module(&source, "field.wc.tsx")
                .unwrap_or_else(|error| panic!("{setup} {handler}: {error}"));
        }
    }

    #[test]
    fn form_control_presents_the_final_validity_with_or_without_a_validator() {
        for validator in ["", "validate: (internals) => internals.setValidity({}),"] {
            let source = format!(
                r#"
                import {{ formControl }} from "@naos-ui/core";
                export function Field({{ label = "Field" }}) {{
                    const form = formControl({{
                        value: () => "",
                        {validator}
                        afterValidate: (internals) => {{ internals.ariaLabel = label; }},
                    }});
                    return <input />;
                }}
            "#
            );
            let code = transform_component_module(&source, "field.wc.tsx")
                .expect("compile field")
                .code;
            // `validateForm()` in the runtime applies the custom message
            // between the two callbacks.
            let (before, after) = code
                .split_once("    afterValidate(__naosInternals) {")
                .expect("callback");
            assert!(after.contains("internals.ariaLabel = this.#props.label"));
            assert_eq!(
                before.contains("    validate(__naosInternals) {"),
                !validator.is_empty()
            );
            assert_eq!(
                before.contains("internals.setValidity({})"),
                !validator.is_empty()
            );
        }
    }

    #[test]
    fn form_control_emits_independent_submission_restoration_and_validation() {
        let source = r#"
          import { formControl, state, onConnected } from "@naos-ui/core";
          export function Field({ required = false }: FieldProps = {}) {
            const values = state([]);
            const form = formControl({
              value: () => { const data = new FormData(); return data; },
              state: () => JSON.stringify(values()),
              validate: (internals: ElementInternals) => internals.setValidity(required && !values().length ? { valueMissing: true } : {}, "Required."),
              restore: (saved, reason) => { if (typeof saved === "string") values.set(JSON.parse(saved)); },
            });
            onConnected(() => { form.internals.role = "group"; });
            return <input />;
          }
        "#;
        let generated = transform_component_module(source, "field.wc.tsx")
            .expect("compile field")
            .code;
        assert!(generated.contains("JSON.stringify(this.#s0)"));
        assert!(
            generated.contains("    validate(__naosInternals) {\n      return ((internals) =>")
        );
        assert!(generated.contains("    restore() {\n      return ((saved, reason) =>"));
        assert!(generated.contains("__naosFormHandle(this).internals.role = \"group\""));
        assert!(!generated.contains("internals: ElementInternals"));
    }

    #[test]
    fn generated_listeners_should_pass_invocation_signals_only_to_handlers_that_take_them() {
        let source = r#"
            import { For, on, state } from "@naos-ui/core";

            function save(event: Event, signal?: AbortSignal) {}

            export function SignalProbe() {
              const rows = state([{ id: "a" }]);
              return (
                <section>
                  <button onClick={(event) => event.preventDefault()}>Plain</button>
                  <button onClick={on(async (event, signal) => { await save(event, signal); })}>Async</button>
                  <button onClick={on((event) => save(event), { capture: true })}>Capture</button>
                  <button onClick={save}>Reference</button>
                  <button onClick={(...values) => save(values[0])}>Rest</button>
                  <button onClick={function (event) { save(event, arguments[1]); }}>Arguments</button>
                  <button onClick={function (event) { save(event); }}>Function</button>
                  <button onClick={function (event) { eval("save(event, arguments[1])"); }}>Eval</button>
                  <button onClick={((event = undefined) => save(event))}>Default</button>
                  <For each={rows()}>
                    {(row) => (
                      <span key={row.id}>
                        <button onClick={() => rows.set([])}>Row</button>
                        <button onClick={on((event, signal) => save(event, signal))}>Row signal</button>
                      </span>
                    )}
                  </For>
                </section>
              );
            }
        "#;

        let result = transform_component_module(source, "signal-probe.wc.tsx")
            .expect("signal probe should compile");
        let code = &result.code;

        assert_contains(code, "listen as __naosListen");
        assert_contains(
            code,
            "this.#node1.addEventListener(\"click\", (event) => event.preventDefault());",
        );
        assert_contains(
            code,
            "__naosListen(this[__naosKernel], this.#node2, \"click\", (__naosEvent, __naosEventSignal) => {",
        );
        assert_contains(
            code,
            "this.#node3.addEventListener(\"click\", (event) => save(event), { capture: true });",
        );
        assert_contains(
            code,
            "__naosListen(this[__naosKernel], this.#node4, \"click\", (__naosEvent, __naosEventSignal) => {",
        );
        assert_contains(code, "save(__naosEvent, __naosEventSignal);");
        assert_contains(
            code,
            "__naosListen(this[__naosKernel], this.#node5, \"click\", (__naosEvent, __naosEventSignal) => {",
        );
        assert_contains(
            code,
            "__naosListen(this[__naosKernel], this.#node6, \"click\", (__naosEvent, __naosEventSignal) => {",
        );
        assert_contains(
            code,
            "this.#node7.addEventListener(\"click\", (__naosEvent) => {",
        );
        // A direct `eval` in a `function` body can read `arguments[1]`.
        assert_contains(
            code,
            "__naosListen(this[__naosKernel], this.#node8, \"click\", (__naosEvent, __naosEventSignal) => {",
        );
        assert_contains(
            code,
            "this.#node9.addEventListener(\"click\", ((event = undefined) => save(event)));",
        );
        // A row handler that cannot observe the signal moves to the list
        // container; one that can keeps its own disposable listener.
        assert_contains(code, "__naosDelegateRows(this.#node");
        let row_listeners = code
            .lines()
            .filter(|line| line.contains("node10Record.l1 = __naosListen(this[__naosKernel], "))
            .collect::<Vec<_>>();
        assert_eq!(row_listeners.len(), 1);
        assert!(row_listeners[0].ends_with("\"click\", (__naosEvent, __naosEventSignal) => {"));
    }

    #[test]
    fn transform_component_module_should_map_common_dom_event_attribute_names() {
        let source = r#"
            import { on } from "@naos-ui/core";

            export function KeyboardButton() {
              return (
                <button
                  onKeyDown={() => {}}
                  onPointerDown={() => {}}
                  onPointerMove={() => {}}
                  onPointerOver={() => {}}
                  onPointerLeave={() => {}}
                  onPointerCancel={() => {}}
                  onContextMenu={() => {}}
                  onBeforeInput={() => {}}
                >
                  Move
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "keyboard-button.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(!result.code.contains("listen as __naosListen"));
        assert!(result.code.contains("\"keydown\", () => {});"));
        assert!(result.code.contains("\"pointerdown\", () => {});"));
        assert!(result.code.contains("\"pointermove\", () => {});"));
        assert!(result.code.contains("\"pointerover\", () => {});"));
        assert!(result.code.contains("\"pointerleave\", () => {});"));
        assert!(result.code.contains("\"pointercancel\", () => {});"));
        assert!(result.code.contains("\"contextmenu\", () => {});"));
        assert!(result.code.contains("\"beforeinput\", () => {});"));
        assert!(!result.code.contains("\"key-down\", () => {});"));
        assert!(!result.code.contains("\"pointer-down\", () => {});"));
    }

    #[test]
    fn transform_component_module_should_lower_event_handlers_and_options_from_ast() {
        let source = r#"
            import { on } from "@naos-ui/core";
            import { handleInput } from "./handlers";

            export function EventOptions() {
              return (
                <section>
                  <button onClick={(event) => event.preventDefault()}>Bare</button>
                  <input onBeforeInput={on(handleInput, { capture: true, passive: false, once: true })} />
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "event-options.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("\"click\", (event) => event.preventDefault());")
        );
        assert!(
            result
                .code
                .contains("handleInput(__naosEvent, __naosEventSignal);")
        );
        assert!(
            result
                .code
                .contains("}, { capture: true, passive: false, once: true });")
        );
    }

    #[test]
    fn transform_component_module_should_reject_string_first_event_helpers() {
        let source = r#"
            import { on } from "@naos-ui/core";

            export function LegacyEvent() {
              return <button onClick={on("click", () => {})}>Legacy</button>;
            }
        "#;

        assert_diagnostic(
            transform_component_module(source, "legacy-event.wc.tsx"),
            "legacy-event.wc.tsx",
            DIAGNOSTIC_CODE_UNSUPPORTED_EVENT_HANDLER,
            "JSX attribute supplies the event name",
            "on(handler, options?)",
        );
        assert_diagnostic_source_span(
            transform_component_module(source, "legacy-event.wc.tsx"),
            source,
            "legacy-event.wc.tsx",
            "on(\"click\", () => {})",
        );
    }

    #[test]
    fn transform_component_module_should_generate_control_flow_and_web_composition_helpers() {
        let source = r#"
            import { Show, computed, effect, event, host, on, state } from "@naos-ui/core";

            export function ToggleList({ visible = true }: ToggleListProps = {}) {
              const pressed = state(false);
              const items = computed(() => pressed() ? ["On"] : ["Off"]);
              const toggled = event<boolean>("toggle-change");

              effect(() => {
                const { element, signal } = host();
                element.dataset.effect = signal.aborted ? "off" : "on";
                return () => {
                  delete element.dataset.effect;
                };
              });

              return (
                <button
                  part="root control"
                  data-state={pressed() ? "on" : "off"}
                  aria-pressed={pressed()}
                  onClick={() => {
                    pressed.update((value) => !value);
                    toggled.emit(pressed());
                  }}
                >
                  <Show when={visible} fallback={<span part="label">Hidden</span>}>
                    <span part="label">Visible</span>
                  </Show>
                  {items().map((item, index) => (
                      <span key={item} part="indicator" data-index={index}>
                        {item}
                      </span>
                  ))}
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "toggle-list.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("__naosControl("));
        assert!(
            result
                .code
                .contains("__naosShowBranch(this.#node1Content, this.#node1Active);")
        );
        assert!(
            result
                .code
                .contains("__naosShowBranch(this.#node1Fallback, !this.#node1Active);")
        );
        assert!(result.code.contains("__naosControl(\"for\""));
        assert!(result.code.contains("__naosInstance.root.append("));
        assert!(!result.code.contains("listen as __naosListen"));
        assert!(
            result
                .code
                .contains("this.#node0.addEventListener(\"click\", () => {")
        );
        assert!(!result.code.contains("on(\"click\""));
        assert!(
            result
                .code
                .contains("__naosCreateKernel(this, ToggleListElement.#kernelSpec, this.#props);")
        );
        assert!(
            result
                .code
                .contains("#host() { return (this.#h ??= __naosHostApi(this[__naosKernel]))(); }")
        );
        assert_contains(&result.code, "__naosSetupLifecycle(ToggleListElement");
        assert!(!result.code.contains("  #flush() {"));
        assert!(!result.code.contains("#eventAbortControllers = new Set();"));
        assert!(!result.code.contains("new AbortController()"));
    }

    #[test]
    fn transform_component_module_should_generate_switch_match_control_flow() {
        let source = r#"
            import { Match, Switch, state } from "@naos-ui/core";

            export function StatusPanel() {
              const status = state("loading");

              return (
                <section>
                  <Switch>
                    <Match when={status() === "loading"}>
                      <p part="status">Loading</p>
                    </Match>
                    <Match when={status() === "error"}>
                      <p part="status error">Error</p>
                    </Match>
                    <Match when={status() === "empty"}>
                      <p part="status">Empty</p>
                    </Match>
                    <Match>
                      <p part="status">Ready</p>
                    </Match>
                  </Switch>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "status-panel.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("__naosControl(\n"));
        assert!(result.code.contains("#node1Selected = -1;"));
        // Conditions stop at the first match.
        assert!(result.code.contains(
            "let node1Selected = -1;\n        if (Boolean(this.#s0 === \"loading\")) node1Selected = 0;\n        else if (Boolean(this.#s0 === \"error\")) node1Selected = 1;\n        else if (Boolean(this.#s0 === \"empty\")) node1Selected = 2;\n        else node1Selected = 3;\n        this.#node1Selected = node1Selected;"
        ), "{}", result.code);
        assert!(
            result
                .code
                .contains("__naosShowBranch(this.#node1Match0, this.#node1Selected === 0);")
        );
        assert!(
            result
                .code
                .contains("__naosShowBranch(this.#node1Match3, this.#node1Selected === 3);")
        );
        assert!(result.code.contains("if (dirty & 1)"));
    }

    #[test]
    fn transform_component_module_should_generate_for_and_index_reconcilers() {
        let source = r#"
            import { For, Index, on, state } from "@naos-ui/core";

            export function ListProbe() {
              const rows = state([{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }]);
              const names = state(["Alpha", "Beta"]);

              return (
                <section>
                  <For each={rows()}>
                    {(row, index) => (
                      <button
                        key={row.id}
                        data-id={row.id}
                        data-index={index}
                        onClick={on(async (event, signal) => {
                          event.preventDefault();
                          if (signal.aborted) return;
                          rows.update((current) => current.filter((item) => item.id !== row.id));
                        }, { capture: true })}
                      >
                        {row.label}
                      </button>
                    )}
                  </For>
                  <Index each={names()}>
                    {(name, index) => (
                      <input data-index={index} value={name()} />
                    )}
                  </Index>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "list-probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // Array-first reconciliation: single ordered record array per list, no Map or Order fields.
        assert!(result.code.contains("#node1Records = [];"));
        assert!(result.code.contains("#node2Records = [];"));
        assert!(!result.code.contains("#node1Order"));
        assert!(!result.code.contains("#node1Bindings"));
        assert_contains(
            &result.code,
            "reconcileKeyedList as __naosReconcileKeyedList",
        );
        assert_contains(
            &result.code,
            "this.#node1Records = __naosReconcileKeyedList(this.#node1, this.#node1Records, node1Items,",
        );
        assert_contains(
            &result.code,
            "(import.meta.env?.DEV ?? true) ? (node1Key) => __naosWarnDuplicateKey(this.#node1, this.localName, node1Key) : undefined",
        );
        assert_contains(&result.code, "node2Record.item = () => node2Record.value;");
        assert_contains(&result.code, "const name = node2Record.item;");
        assert!(
            result
                .code
                .contains("__naosSetValue(node2Record.n0, name());")
        );
        assert!(result.code.contains("l0: null"));
        assert_contains(&result.code, "node1StaleRecord.l0();");
        let (_, create_method) = result
            .code
            .split_once("#node1CreateRecord(node1Value, node1Index, node1Key) {")
            .expect("generated row create method");
        assert_eq!(result.code.matches("__naosListen(").count(), 1);
        assert_contains(
            create_method,
            "node1Record.l0 = __naosListen(this[__naosKernel]",
        );
        assert_contains(create_method, "const row = node1Record.value;");
        assert_contains(create_method, "this.#updateS0(");
        assert!(result.code.contains("}, { capture: true });"));
        assert_contains(
            &result.code,
            "this.#node1PatchRecord(node1Record, node1Value, node1Index)",
        );
        assert_contains(
            &result.code,
            "#node2PatchRecord(node2Record, node2Value, index, __naosDirty) {",
        );
        assert!(!result.code.contains("this.#node1.replaceChildren("));
        assert!(!result.code.contains("this.#node2.replaceChildren("));
        assert!(!result.code.contains(".map(("));
        assert!(!result.code.contains("@naos-ui/motion"));
        assert!(!result.code.contains("__naosFlipMovedElements"));
    }

    #[test]
    fn transform_component_module_should_generate_keyed_for_flip_motion() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function FlipListProbe() {
              const rows = state([{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }]);

              return (
                <section>
                  <For each={rows()} motion="flip">
                    {(row, index) => (
                      <button key={row.id} data-index={index}>
                        {row.label}
                      </button>
                    )}
                  </For>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "flip-list-probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains(
            "import { flipMovedElements as __naosFlipMovedElements } from \"@naos-ui/motion\";"
        ));
        // Rows are measured only when the key order or the key set changes
        // (#454), so a row patch reads no layout.
        for expected in [
            "let node1FlipRects;",
            "let node1FlipChanged = node1Items.length !== this.#node1Records.length;",
            "for (let node1Index = 0; !node1FlipChanged && node1Index < node1Items.length; node1Index += 1) {",
            "  const node1FlipRecord = this.#node1Records[node1Index];",
            "  const index = node1Index;",
            "  const row = node1Items[node1Index];",
            "  if (node1FlipRecord.dup || node1FlipRecord.key !== (row.id)) node1FlipChanged = true;",
            "if (node1FlipChanged) {",
            "  node1FlipRects = new Map();",
            "    if (!node1FlipRecord.dup) node1FlipRects.set(node1FlipRecord.node, node1FlipRecord.node.getBoundingClientRect());",
            "if (node1FlipRects !== undefined) __naosFlipMovedElements(node1FlipRects);",
        ] {
            assert_contains(&result.code, expected);
        }
        assert_contains(&result.code, "__naosReconcileKeyedList(this.#node1,");
        let flip_check = result
            .code
            .find("let node1FlipChanged")
            .unwrap_or(usize::MAX);
        let reconcile = result.code.find("__naosReconcileKeyedList(").unwrap_or(0);
        assert!(flip_check < reconcile, "{}", result.code);
    }

    #[test]
    fn flip_key_check_should_keep_the_key_expression_grouped() {
        // `!==` binds tighter than `??`, `||`, and `?:`, so the key is
        // parenthesized before it is compared with the previous order.
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function FlipKeys() {
              const rows = state([{ id: "a", label: "Alpha" }]);
              return (
                <ul>
                  <For each={rows()} motion="flip">
                    {(row, index) => <li key={row.id ?? index}>{row.label}</li>}
                  </For>
                </ul>
              );
            }
        "#;
        let result = match transform_component_module(source, "flip-keys.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        assert_contains(
            &result.code,
            "  if (node1FlipRecord.dup || node1FlipRecord.key !== (row.id ?? index)) node1FlipChanged = true;",
        );
    }

    #[test]
    fn transform_component_module_should_render_a_sole_list_into_its_parent() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function RowTable() {
              const rows = state([{ id: 1, label: "One" }]);
              const selected = state(0);

              return (
                <table>
                  <tbody>
                    <For each={rows()}>
                      {(row) => (
                        <tr key={row.id} class={selected() === row.id ? "danger" : ""}>
                          <td class="col-md-1">{row.id}</td>
                          <td>{row.label}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              );
            }
        "#;

        let result = transform_component_module(source, "row-table.wc.tsx")
            .expect("row table should compile");

        // `tbody > tr`, without a `display: contents` wrapper.
        assert_contains(
            &result.code,
            "this.#node1 = this.#node2 = __naosEl(\"tbody\")",
        );
        assert_contains(&result.code, "this.#node2 = this.#node1;");
        assert_not_contains(&result.code, "__naosControl(");
        assert_not_contains(&result.code, "requiredHydrationElement(\"node2\")");
        // Native-only rows clone directly in the main document without inertDocument (#533).
        assert_contains(&result.code, "let __naosFor2Row;");
        assert_not_contains(&result.code, "__naosInertEl");
        assert_contains(
            &result.code,
            "return (__naosFor2Row ??= __naosEl(\"tr\", 0, __naosEl(\"td\", [\"class\", \"col-md-1\"], \"\"), __naosEl(\"td\", 0, \"\"))).cloneNode(true);",
        );
        assert_contains(&result.code, "const for2Node1 = for2Node0.firstChild;");
        // Retained rows write a value only when it changed.
        assert_contains(&result.code, "if (__naos_v0 !== node2Record.v0) ");
        assert_contains(
            &result.code,
            "node2Record.t2.data = node2Record.v1 = __naos_v1;",
        );

        let dsd = render_declarative_shadow_dom_module(source, "row-table.wc.tsx", None)
            .expect("row table should render");
        assert!(
            dsd.template_html
                .contains("<tbody data-naos-node=\"node1\"></tbody>"),
            "{}",
            dsd.template_html
        );
        assert_not_contains(&dsd.template_html, "data-naos-control");
    }

    #[test]
    fn transform_component_module_should_reapply_row_attributes_beside_a_spread() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function SpreadRows() {
              const items = state([{ id: 1, attrs: { title: "spread" }, title: "explicit", label: "One" }]);

              return (
                <ul>
                  <For each={items()}>
                    {(item) => (
                      <li key={item.id} {...item.attrs} title={item.title} data-label={item.label}>
                        <span data-label={item.label}>{item.label}</span>
                      </li>
                    )}
                  </For>
                </ul>
              );
            }
        "#;

        let result = transform_component_module(source, "spread-rows.wc.tsx")
            .expect("spread rows should compile");
        let (_, patch) = result
            .code
            .split_once("#node1PatchRecord(")
            .expect("generated row patch method");

        // The spread rewrites or removes `title` on every update, so the
        // explicit attribute after it is re-applied every time, not cached.
        assert_contains(
            patch,
            "__naosSetAttr(node1Record.n0, \"title\", item.title);",
        );
        assert_contains(
            patch,
            "__naosSetAttr(node1Record.n0, \"data-label\", item.label);",
        );
        // An element without a spread still writes only changed values.
        assert_contains(
            patch,
            "if (__naos_v3 !== node1Record.v3) __naosSetAttr(node1Record.n1, \"data-label\", node1Record.v3 = __naos_v3);",
        );
    }

    #[test]
    fn transform_component_module_should_keep_the_list_wrapper_beside_siblings() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function TitledList() {
              const items = state([{ id: 1, label: "One" }]);

              return (
                <ul>
                  <li>Header</li>
                  <For each={items()}>{(item) => <li key={item.id}>{item.label}</li>}</For>
                </ul>
              );
            }
        "#;

        let result = transform_component_module(source, "titled-list.wc.tsx")
            .expect("titled list should compile");

        assert_contains(&result.code, "__naosControl(\"for\")");
    }

    #[test]
    fn transform_component_module_should_keep_moved_components_alive_only_without_lifecycle() {
        let plain = r#"
            import { state } from "@naos-ui/core";

            export function Plain() {
              const count = state(0);
              return <button onClick={() => count.set(count() + 1)}>{count()}</button>;
            }
        "#;
        let result = transform_component_module(plain, "plain.wc.tsx")
            .expect("plain component should compile");
        assert_contains(&result.code, ", __naosConnectedMove);");

        let with_signal = r#"
            import { state } from "@naos-ui/core";

            export function Pending() {
              const count = state(0);
              return (
                <button onClick={async (event, signal) => { if (!signal.aborted) count.set(1); }}>
                  {count()}
                </button>
              );
            }
        "#;
        let result = transform_component_module(with_signal, "pending.wc.tsx")
            .expect("signal handler should compile");
        assert_not_contains(&result.code, "connectedMoveCallback");

        let with_effect = r#"
            import { effect, state } from "@naos-ui/core";

            export function Watcher() {
              const count = state(0);
              effect(() => { document.title = String(count()); });
              return <p>{count()}</p>;
            }
        "#;
        let result = transform_component_module(with_effect, "watcher.wc.tsx")
            .expect("effect component should compile");
        assert_not_contains(&result.code, "connectedMoveCallback");
    }

    #[test]
    fn transform_component_module_should_lower_keyed_selector_bindings() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function SelectorProbe() {
              const rows = state([{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }]);
              const selected = state("a");
              const isSelected = (id: string) => selected() === id;

              return (
                <section>
                  <For each={rows()}>
                    {(row) => (
                      <button
                        key={row.id}
                        aria-selected={isSelected(row.id)}
                        data-state={isSelected(row.id) ? "selected" : "idle"}
                      >
                        {row.label}
                      </button>
                    )}
                  </For>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "selector-probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // List-level keyed selector registration (#533): one shared callback
        // reusing `record.key`, zero per-row closures and zero per-row Map entries.
        assert!(result.code.contains("#k0(v) { return this.#s1 === v; }"));
        assert_contains(&result.code, "registerKeyedList as __naosRegisterKeyedList");
        assert_contains(
            &result.code,
            "__naosRegisterKeyedList(kernel, \"isSelected\", () => this.#node1Records, (r) => this.#node1Keyed0(r));",
        );
        assert_contains(&result.code, "#node1Keyed0(node1Record) {");
        assert_contains(&result.code, "const row = node1Record.value;");
        assert_not_contains(&result.code, "registerKeyedBinding");
        assert_not_contains(&result.code, "unregisterKeyedBinding");
        assert_not_contains(&result.code, "for1Binding0Key");
        assert_not_contains(&result.code, "#createBindings()");
        assert!(result.code.contains("if (dirty & 1)"));
        assert!(!result.code.contains("if (dirty & 3)"));
    }

    #[test]
    fn generated_output_should_delegate_shared_kernel_helpers_without_inline_copies() {
        let source = r#"
            import { effect, For, state } from "@naos-ui/core";

            export function SharedKernelProbe() {
              const rows = state([{ id: "a", label: "Alpha" }]);
              const selected = state("a");
              const isSelected = (id: string) => selected() === id;

              effect(() => {
                document.body.dataset.selected = selected();
              });

              return (
                <section data-selected={selected()}>
                  <button onClick={() => selected.set("a")}>Select</button>
                  <For each={rows()}>
                    {(row) => <button key={row.id} aria-selected={isSelected(row.id)}>{row.label}</button>}
                  </For>
                </section>
              );
            }
        "#;

        let result = transform_component_module(source, "shared-kernel-probe.wc.tsx")
            .expect("shared-kernel probe should compile");

        assert_contains(&result.code, "setAttr as __naosSetAttr");
        // The click handler cannot observe an invocation signal.
        assert_not_contains(&result.code, "listen as __naosListen");
        assert_contains(
            &result.code,
            "this.#node1.addEventListener(\"click\", () => this.#setS1(\"a\"));",
        );
        assert_contains(&result.code, "runEffect as __naosRunEffect");
        assert_contains(
            &result.code,
            "reconcileKeyedList as __naosReconcileKeyedList",
        );
        assert_not_contains(&result.code, "inertEl as __naosInertEl");
        assert_contains(&result.code, "registerKeyedList as __naosRegisterKeyedList");
        assert_not_contains(&result.code, "function reconcileKeyedNodes");
        assert_not_contains(&result.code, ".moveBefore(");
        assert_not_contains(&result.code, "#effectCleanups");
        assert_not_contains(&result.code, "#keyedBindingRegistry");
        assert_not_contains(&result.code, "#runKeyedBindings");
        assert_not_contains(&result.code, "new AbortController()");
        assert_not_contains(&result.code, ".insertBefore(");
    }

    #[test]
    fn generated_static_components_should_skip_empty_kernel_shell_members() {
        let source = r#"
            export function Board() {
              return <section aria-label="Board" />;
            }
        "#;

        let result = transform_component_module(source, "board.wc.tsx")
            .expect("static board should compile");

        assert_not_contains(&result.code, "#createBindings()");
        assert_not_contains(&result.code, "    wire() {");
        assert_not_contains(&result.code, "    update(__naosInstance");
        assert_not_contains(&result.code, "#props = {");
        assert_not_contains(&result.code, "#state = {};");
        assert_not_contains(&result.code, "markDirty as __naosMarkDirty");
        assert_not_contains(&result.code, "flushSync as __naosFlushSync");
    }

    #[test]
    fn transform_component_module_should_reject_unkeyed_map_jsx_children() {
        let source = r#"
            import { computed } from "@naos-ui/core";

            export function List() {
              const items = computed(() => ["One", "Two"]);

              return (
                <ul>
                  {items().map((item) => <li>{item}</li>)}
                </ul>
              );
            }
        "#;

        let error = transform_component_module(source, "list.wc.tsx")
            .expect_err("unkeyed map JSX child should be rejected");

        assert!(error.to_string().contains("require a key attribute"));
    }

    #[test]
    fn transform_component_module_should_reject_map_block_bodies() {
        let source = r#"
            import { computed } from "@naos-ui/core";

            export function List() {
              const items = computed(() => ["One", "Two"]);

              return (
                <ul>
                  {items().map((item) => {
                    return <li key={item}>{item}</li>;
                  })}
                </ul>
              );
            }
        "#;

        let error = transform_component_module(source, "list.wc.tsx")
            .expect_err("map block body should be rejected");

        assert!(error.to_string().contains("expression body"));
    }

    #[test]
    fn transform_component_module_should_reject_non_jsx_map_returns() {
        let source = r#"
            import { computed } from "@naos-ui/core";

            export function List() {
              const items = computed(() => ["One", "Two"]);

              return <ul>{items().map((item) => item)}</ul>;
            }
        "#;

        let error = transform_component_module(source, "list.wc.tsx")
            .expect_err("non-JSX map return should be rejected");

        assert!(error.to_string().contains("must return a JSX element"));
    }

    #[test]
    fn transform_component_module_should_reject_conditional_jsx_children() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Status() {
              const ready = state(false);

              return (
                <section>
                  {ready() ? <span>Ready</span> : <span>Waiting</span>}
                </section>
              );
            }
        "#;

        let error = transform_component_module(source, "status.wc.tsx")
            .expect_err("conditional JSX child should be rejected");

        assert!(
            error
                .to_string()
                .contains("Use explicit <Show> or <Switch>")
        );
    }

    #[test]
    fn transform_component_module_should_reject_invalid_switch_match_structure() {
        let source = r#"
            import { Match, Switch, state } from "@naos-ui/core";

            export function StatusPanel() {
              const ready = state(false);

              return (
                <Switch>
                  <Match>Default</Match>
                  <Match when={ready()}>Ready</Match>
                </Switch>
              );
            }
        "#;

        let error = transform_component_module(source, "status-panel.wc.tsx")
            .expect_err("default Match before conditional Match should be rejected");

        assert!(
            error
                .to_string()
                .contains("default <Match> must be the last arm")
        );
    }

    #[test]
    fn transform_component_module_should_reject_match_outside_switch() {
        let source = r#"
            import { Match, state } from "@naos-ui/core";

            export function StatusPanel() {
              const ready = state(false);

              return <Match when={ready()}>Ready</Match>;
            }
        "#;

        let error = transform_component_module(source, "status-panel.wc.tsx")
            .expect_err("Match outside Switch should be rejected");

        assert!(error.to_string().contains("direct child of <Switch>"));
    }

    #[test]
    fn transform_component_module_should_rewrite_nested_pascal_components() {
        let source = r#"
            import { Counter as BaseCounter } from "./counter.wc.tsx";

            export function Dashboard() {
              return (
                <section>
                  <BaseCounter initialCount={1} onValueChange={(event) => {
                    console.log(event.detail);
                  }} />
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "dashboard.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("import \"./counter.wc.tsx\";"));
        assert!(result.code.contains("__naosEl(\"x-counter\""));
        assert!(result.code.contains("initial-count"));
        assert!(
            result
                .code
                .contains("this.#node1.addEventListener(\"value-change\", ")
        );
    }

    #[test]
    fn transform_component_module_should_pass_child_component_props_through_batched_writes() {
        let source = r#"
            import { For, state } from "@naos-ui/core";
            import { Card } from "./card.wc.tsx";

            export function Board() {
              const total = state(0);
              const cards = state([{ id: 1, label: "One" }]);

              return (
                <section>
                  <Card itemCount={total()} value={total()} disabled={total() > 3} aria-label={String(total())} />
                  <input value={total()} />
                  <For each={cards()}>
                    {(card) => <Card key={card.id} label={card.label} />}
                  </For>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "board.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(&result.code, "setChildAttr as __naosSetChildAttr");
        assert_contains(&result.code, "setChildProp as __naosSetChildProp");
        assert_contains(
            &result.code,
            "__naosSetChildAttr(this.#node1, \"item-count\", node1_item_count_value, true, \"itemCount\");",
        );
        assert_contains(
            &result.code,
            "__naosSetChildAttr(this.#node1, \"value\", node1_value_value) || __naosSetChildProp(this.#node1, \"value\", node1_value_value == null ? node1_value_value : node1_value_value === false ? \"\" : String(node1_value_value), \"\");",
        );
        assert_contains(
            &result.code,
            "const node1_disabled_value = node1_disabled_valueRaw == null ? node1_disabled_valueRaw : Boolean(node1_disabled_valueRaw); __naosSetChildAttr(this.#node1, \"disabled\", node1_disabled_value); __naosSetChildProp(this.#node1, \"disabled\", node1_disabled_value, false);",
        );
        assert_contains(
            &result.code,
            "__naosSetChildAttr(this.#node1, \"aria-label\", node1_aria_label_value, false);",
        );
        // List rows cache the normalized value and hand only changes to the
        // child. A created row writes even a removed value, so a boolean prop
        // that defaults to `true` gets `false` (#287).
        assert_contains(
            &result.code,
            "n0: for3Node0, v0: undefined };\n    this.#node3PatchRecord(node3Record, node3Value, node3Index);\n    return node3Record;",
        );
        // The row cache keeps `false` apart from `null`/`undefined`, which
        // restore the child's default, and keeps rich values as they are.
        assert_contains(&result.code, "const __naos_v0 = (card.label) ?? null;");
        assert_contains(
            &result.code,
            "if (__naos_v0 !== node3Record.v0) __naosSetChildAttr(node3Record.n0, \"label\", node3Record.v0 = __naos_v0);",
        );
        assert_not_contains(&result.code, "__naosSetAttr(node3Record.n0");
        // Native elements keep the plain attribute helper and live property write.
        assert_contains(&result.code, "__naosSetValue(this.#node2, this.#s0);");
    }

    #[test]
    fn transform_component_module_should_route_custom_element_attributes_through_child_writer() {
        let source = r#"
            import { For, state } from "@naos-ui/core";

            export function Board() {
              const label = state("x");
              const extra = state({});
              const rows = state([{ id: 1, label: "One" }]);

              return (
                <section>
                  <naos-button label={label()} spellcheck={label() === "x"} aria-label={label()} />
                  <naos-chip {...extra()} label={label()} />
                  <For each={rows()}>
                    {(row) => <naos-tag key={row.id} label={row.label} />}
                  </For>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "board.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // A lowercase custom element batches like a compiler-known child (#231).
        assert_contains(
            &result.code,
            "__naosSetChildAttr(this.#node1, \"label\", node1_label_value);",
        );
        assert_contains(
            &result.code,
            "__naosSetChildAttr(this.#node1, \"aria-label\", node1_aria_label_value, false);",
        );
        // Enumerated keyword attributes keep their native keyword writes.
        assert_contains(&result.code, "__naosSetAttr(this.#node1, \"spellcheck\"");
        // A spread rewrites the same names, so that element keeps plain writes.
        assert_not_contains(&result.code, "__naosSetChildAttr(this.#node2");
        // List rows hand changed values to the child writer as well.
        assert_contains(
            &result.code,
            "__naosSetChildAttr(node3Record.n0, \"label\", node3Record.v0 = __naos_v0);",
        );
        assert_not_contains(&result.code, "__naosSetAttr(node3Record.n0");
    }

    #[test]
    fn transform_component_module_should_name_rich_child_props_and_wire_row_roots() {
        let source = r#"
            import { For, state } from "@naos-ui/core";
            import { TodoList } from "./todo-list.wc.tsx";

            export function Board() {
              const rows = state([{ id: 1, tags: ["a"] }]);

              return (
                <ul>
                  <For each={rows()}>
                    {(row) => (
                      <TodoList
                        key={row.id}
                        data-id={row.id}
                        todoItems={row.tags}
                        onRowSelect={() => rows.set([])}
                      />
                    )}
                  </For>
                </ul>
              );
            }
        "#;

        let result = match transform_component_module(source, "board.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // The child writer gets the authored name, so it finds the rich prop (#230).
        assert_contains(
            &result.code,
            "__naosSetChildAttr(node1Record.n0, \"todo-items\", node1Record.v1 = __naos_v1, true, \"todoItems\");",
        );
        assert_contains(&result.code, "const __naos_v1 = (row.tags) ?? null;");
        // `key`, `data-*` and `on*` work on a child component row root (#239).
        assert_contains(&result.code, "(row, index) => (row.id)");
        assert_contains(
            &result.code,
            "document.importNode((__naosFor1Row ??= __naosInertEl(\"x-todo-list\")), true);",
        );
        assert_contains(
            &result.code,
            "__naosSetChildAttr(node1Record.n0, \"data-id\", node1Record.v0 = __naos_v0);",
        );
        assert_contains(
            &result.code,
            "__naosListen(this[__naosKernel], for1Node0, \"row-select\",",
        );
        assert_not_contains(&result.code, "\"key\"");
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_leave_rich_child_props_to_hydration() {
        let source = r#"
            import { TodoList } from "./todo-list.wc.tsx";

            export function Board({ tags = ["a", "b"] }: { tags?: string[] } = {}) {
              return (
                <section>
                  <TodoList todoItems={tags} options={{ dense: true }} label={"a"} />
                  <naos-tag-list items={tags} style={{ color: "red" }} />
                  <TodoList style={{ color: "blue" }} />
                </section>
              );
            }
        "#;

        let result = match render_declarative_shadow_dom_module(source, "board.wc.tsx", None) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        // Rich values have no attribute form; the client assigns them (#230).
        assert_not_contains(&result.html, "todo-items=");
        assert_not_contains(&result.html, "options=");
        assert_not_contains(&result.html, "items=");
        assert_contains(&result.html, "label=\"a\"");
        assert_contains(&result.html, "style=\"color: red\"");
        // A child component's `style` object is a prop like any other.
        assert_not_contains(&result.html, "[object Object]");
        assert_not_contains(&result.html, "color: blue");
    }

    #[test]
    fn transform_component_module_should_generate_native_jsx_spread_attributes() {
        let source = r#"
            import { computed, state } from "@naos-ui/core";

            export function SpreadButton() {
              const active = state(false);
              const triggerProps = computed(() => ({
                "aria-selected": active(),
                className: "from-spread",
                hidden: false,
                onKeyDown(event) {
                  event.preventDefault();
                },
                onPointerMove(event) {
                  event.preventDefault();
                },
                onPointerOver(event) {
                  event.preventDefault();
                },
                onPointerLeave(event) {
                  event.preventDefault();
                },
                onPointerCancel(event) {
                  event.preventDefault();
                },
                style: { color: active() ? "red" : "blue" },
                tabIndex: 0,
              }));

              return (
                <button part="before" {...triggerProps()} part="after" data-state={active() ? "on" : "off"}>
                  Press
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "spread-button.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("#node0Spread0 = __naosSpreadCache();"));
        assert!(
            result.code.contains(
                "__naosApplySpreadAttributes(this.#node0, this.#node0Spread0, this.#c0());"
            )
        );
        assert!(
            result
                .code
                .contains("applySpreadAttributes as __naosApplySpreadAttributes")
        );
        assert!(!result.code.contains("#applySpreadAttributes"));
        assert!(!result.code.contains("#applySpreadValue"));
        assert!(!result.code.contains("#createBindings()"));
        let spread_index = result
            .code
            .find("__naosApplySpreadAttributes(this.#node0, this.#node0Spread0, this.#c0());")
            .expect("spread update should be generated");
        let explicit_after_index = result.code[spread_index..]
            .find("this.#node0.setAttribute(\"part\", \"after\");")
            .expect("explicit attribute after spread should be re-applied during update");
        assert!(explicit_after_index > 0);
        // Bindings after a spread run on every flush: the re-applied explicit
        // attribute and data-state share one unguarded block.
        let update = generated_update_method(&result.code);
        assert_contains(
            update,
            "      }\n      {\n        this.#node0.setAttribute(\"part\", \"after\");\n        __naosSetAttr(this.#node0, \"data-state\", this.#s0 ? \"on\" : \"off\");",
        );
        assert_not_contains(update, "if (!(");
    }

    #[test]
    fn transform_component_module_should_lower_inspect_to_dev_tracing() {
        let source = r#"
            import { computed, inspect, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);
              const doubled = computed(() => count() * 2);

              inspect(count(), doubled());

              return (
                <button onClick={() => count.set(count() + 1)}>{count()}</button>
              );
            }
        "#;

        let result = match transform_component_module(source, "probe.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains(
            "if (import.meta.env?.DEV ?? true) console.debug(\"[naos] <\" + this.localName + \"> inspect(count(), doubled())\", this.#s0, this.#c0());"
        ));
        // The tracing step rides the dependency-gated update path.
        let inspect_index = result
            .code
            .find("> inspect(count(), doubled())")
            .expect("inspect step should be generated");
        let gate_index = result.code[..inspect_index]
            .rfind("    if (dirty & ")
            .expect("inspect step should be dependency gated");
        assert!(result.code[gate_index..inspect_index].contains("if (dirty & 1)"));
    }

    #[test]
    fn transform_component_module_should_reject_empty_inspect() {
        let source = r#"
            import { inspect, state } from "@naos-ui/core";

            export function Probe() {
              const count = state(0);

              inspect();

              return <span>{count()}</span>;
            }
        "#;

        let error = transform_component_module(source, "probe.wc.tsx")
            .expect_err("empty inspect should be rejected");
        assert!(
            error
                .to_string()
                .contains("inspect() requires at least one value expression.")
        );
    }

    #[test]
    fn transform_component_module_should_expose_clx_class_helper() {
        let source = r#"
            import { clx, state } from "@naos-ui/core";

            export function Chip() {
              const active = state(false);

              return (
                <span
                  class={clx("chip", active() && "chip--active", { "chip--idle": !active() })}
                  onClick={() => active.set(!active())}
                >
                  Chip
                </span>
              );
            }
        "#;

        let result = match transform_component_module(source, "chip.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("clx as __naosClx"));
        assert!(!result.code.contains("function __naosClx(...inputs) {"));
        assert!(!result.code.contains("#createBindings()"));
        assert!(result.code.contains(
            "__naosClx(\"chip\", this.#s0 && \"chip--active\", { \"chip--idle\": !this.#s0 })"
        ));
        assert!(!result.code.contains("import { clx"));
        // clx() is pure, so the class binding is gated on its arguments' reads.
        assert_contains(
            &result.code,
            "if (dirty & 1) {\n        __naosSetAttr(this.#node0, \"class\", __naosClx(",
        );
    }

    #[test]
    fn transform_component_module_should_skip_unchanged_writes_of_broad_bindings() {
        let source = r#"
            import { Show, state } from "@naos-ui/core";
            import { describe } from "./describe.ts";

            export function Status() {
              const count = state(0);

              return (
                <section title={describe(count())} aria-label={describe(count())} data-count={count()}>
                  {describe(count())}
                  <input value={describe(count())} />
                  <Show when={count() > 0}>
                    <b>Positive</b>
                  </Show>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "status.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        let update = generated_update_method(&result.code);

        // Helper calls cannot be classified, so these bindings run on every
        // flush and compare against the live DOM before writing.
        assert_contains(
            update,
            "__naosDiffAttr(this.#node0, \"title\", describe(this.#s0));",
        );
        assert_contains(
            update,
            "__naosDiffAttr(this.#node0, \"aria-label\", describe(this.#s0), false);",
        );
        assert_contains(
            update,
            "const text0_value = __naosChildText(describe(this.#s0)); if (this.#text0.data !== text0_value) this.#text0.data = text0_value;",
        );
        // Known dependencies keep the direct write; live properties keep syncing.
        assert_contains(
            update,
            "__naosSetAttr(this.#node0, \"data-count\", this.#s0);",
        );
        assert_contains(update, "__naosSetValue(this.#node1, describe(this.#s0));");
        // Show branches are written only when their visibility flips.
        assert_contains(
            update,
            "__naosShowBranch(this.#node2Content, this.#node2Active);",
        );
    }

    #[test]
    fn transform_component_module_should_group_update_guards_by_dependency() {
        let source = r#"
            import { clx as cx, computed, state } from "@naos-ui/core";

            export function Cell({ tone = "plain" }: { tone?: string }) {
              const count = state(0);
              const other = state(0);
              const total = computed(() => count() + other());

              return (
                <span
                  class={cx("cell", tone)}
                  data-count={count()}
                  title={String(count())}
                >
                  Static {count()}
                  <b>Total: {total()}</b>
                  <i>Fixed text</i>
                </span>
              );
            }
        "#;

        let result = match transform_component_module(source, "cell.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        let update = generated_update_method(&result.code);

        // Bitmask guards: tone=1, count=2, other=4 -> combined mask 7.
        assert_contains(update, "if (!(dirty & 7)) return;");
        assert_not_contains(update, "#createBindings()");
        assert_not_contains(update, "dirtySources.has(");
        // An aliased clx() call is pure too.
        assert_contains(
            update,
            "if (dirty & 1) {\n        __naosSetAttr(this.#node0, \"class\", __naosClx(\"cell\", this.#props.tone));",
        );
        // Consecutive steps with the same sources share one guard.
        assert_contains(
            update,
            "    if (dirty & 2) {\n        __naosSetAttr(this.#node0, \"data-count\", this.#s0);\n        __naosSetAttr(this.#node0, \"title\", String(this.#s0));\n        this.#text1.data = __naosChildText(this.#s0);\n      }",
        );
        // Computeds resolve to their transitive sources (`count | other` = 6).
        assert_contains(update, "if (dirty & 6) {");
        assert_not_contains(update, "__naosShouldUpdate");
        assert_not_contains(&result.code, "shouldUpdate as __naosShouldUpdate");
        // Static text is created with its value and never rewritten by #update.
        assert_contains(&result.code, "__naosEl(\"i\", 0, \"Fixed text\")");
        assert_contains(&result.code, "\"Static \",");
        assert_not_contains(update, "Fixed text");
        assert_not_contains(update, "dirty === -1) {");
        // Nothing reads static text after mount, so it has no field and
        // hydration keeps the prerendered text as it is (#452).
        assert_not_contains(&result.code, "#text4");
        assert_not_contains(&result.code, "\"Fixed text\") this.");
    }

    #[test]
    fn transform_component_module_should_respect_clx_import_alias() {
        let source = r#"
            import { clx as classNames, state } from "@naos-ui/core";

            export function Tag() {
              const active = state(false);

              return (
                <span
                  class={classNames({ active: active() })}
                  onClick={() => active.set(!active())}
                >
                  Tag
                </span>
              );
            }
        "#;

        let result = match transform_component_module(source, "tag.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("clx as __naosClx"));
        assert!(result.code.contains("__naosClx({ active: this.#s0 })"));
    }

    #[test]
    fn transform_component_module_should_apply_style_objects_with_custom_properties() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Meter() {
              const level = state(0);

              return (
                <div style={{ "--meter-level": String(level()), opacity: level() > 0 ? "1" : false }}>
                  <button onClick={() => level.set(level() + 1)}>Raise</button>
                </div>
              );
            }
        "#;

        let result = match transform_component_module(source, "meter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // Static keys compile to one property write each, with the last
        // applied value cached per property instead of a generic style cache.
        assert_contains(&result.code, "#node0Style0 = null;");
        assert_contains(&result.code, "#node0Style1 = null;");
        assert_contains(
            &result.code,
            "const node0_style0_value = (String(this.#s0)), node0_style1_value = (this.#s0 > 0 ? \"1\" : false); this.#node0Style0 = __naosSetStyleProp(this.#node0, \"--meter-level\", node0_style0_value, this.#node0Style0); this.#node0Style1 = __naosSetStyleProp(this.#node0, \"opacity\", node0_style1_value, this.#node0Style1);",
        );
        assert_contains(&result.code, "setStyleProp as __naosSetStyleProp");
        assert_not_contains(&result.code, "StyleCache");
        assert_not_contains(&result.code, "applyStyleValue as");
        // Style objects alone must not import the full spread helper.
        assert!(!result.code.contains("applySpreadAttributes as"));
    }

    #[test]
    fn transform_component_module_should_keep_dynamic_style_values_on_the_generic_path() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Meter() {
              const level = state(0);
              const key = state("color");
              const extra = state({});

              return (
                <section>
                  <div style={level() > 0 ? "color: red" : { opacity: "0.5" }}></div>
                  <div style={{ [key()]: "red" }}></div>
                  <div style={{ ...extra(), color: "red" }}></div>
                  <div style={{ color: "red", color: "blue" }}></div>
                  <div {...extra()} style={{ color: "red" }}></div>
                  <div style={{ border: "1px solid", borderColor: level() > 0 ? "red" : null }}></div>
                </section>
              );
            }
        "#;

        let result = match transform_component_module(source, "meter.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        // Two standard properties may overlap (shorthand and longhand), so
        // only re-applying the whole object keeps the authored order.
        for node in ["node1", "node2", "node3", "node4", "node5", "node6"] {
            assert_contains(
                &result.code,
                &format!("__naosApplyStyleValue(this.#{node}, this.#{node}StyleCache, ("),
            );
        }
        assert_not_contains(&result.code, "__naosSetStyleProp");
    }

    #[test]
    fn transform_component_module_should_keep_static_style_strings_as_attributes() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Banner() {
              const open = state(false);

              return (
                <div style="color: red" data-open={open() ? "yes" : "no"}>
                  <button onClick={() => open.set(!open())}>Toggle</button>
                </div>
              );
            }
        "#;

        let result = match transform_component_module(source, "banner.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(result.code.contains("[\"style\", \"color: red\"]"));
        assert!(!result.code.contains("#applyStyleValue"));
        assert!(!result.code.contains("__naosClx"));
    }

    #[test]
    fn transform_component_module_should_reject_jsx_spread_on_pascal_components() {
        let source = r#"
            import { computed } from "@naos-ui/core";
            import { Counter } from "./counter.wc.tsx";

            export function Dashboard() {
              const counterProps = computed(() => ({ initialCount: 1 }));

              return <Counter {...counterProps()} />;
            }
        "#;

        let error = transform_component_module(source, "dashboard.wc.tsx")
            .expect_err("component spread should be rejected");

        assert!(
            error
                .to_string()
                .contains("JSX spread attributes are supported only on native elements")
        );
    }

    #[test]
    fn transform_component_module_should_generate_slots_and_shadow_styles() {
        let source = r#"
            import { type ComponentOptions } from "@naos-ui/core";
            import css from "./button.css?inline";

            export const options = {
              styles: [css],
            } satisfies ComponentOptions;

            export function Button() {
              return (
                <button part="button">
                  <slot name="icon" />
                  <slot />
                </button>
              );
            }
        "#;

        let result = match transform_component_module(source, "button.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert!(
            result
                .code
                .contains("import css from \"./button.css?inline\";")
        );
        assert!(result.code.contains("__naosLazySheet([css])"));
        assert!(result.code.contains("styles: __naosComponentStyles"));
        assert!(
            result.code.contains(
                "<button part=\"button\"><slot name=\"icon\"></slot><slot></slot></button>"
            )
        );
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_serialize_counter_shell() {
        let source = r#"
            import { event, state, type ComponentOptions } from "@naos-ui/core";

            export const options = {
              styles: [":host { display: inline-block; }"],
            } satisfies ComponentOptions;

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const change = event<number>("change");

              return (
                <button part="button" data-count={count()} onClick={() => change.emit(count())}>
                  {`${label}: ${count()}`}
                </button>
              );
            }
        "#;

        let result = match render_declarative_shadow_dom_module(
            source,
            "counter.wc.tsx",
            Some(r#"{"label":"Clicks"}"#),
        ) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert_eq!(result.tag_name, "x-counter");
        assert!(result.uses_declarative_shadow_dom);
        assert!(result.html.starts_with("<x-counter label=\"Clicks\">"));
        assert!(
            result
                .template_html
                .contains("<template shadowrootmode=\"open\">")
        );
        assert!(
            result
                .template_html
                .contains("<style data-naos-style>:host { display: inline-block; }</style>")
        );
        assert!(result.template_html.contains("data-naos-root=\"\""));
        assert!(result.template_html.contains("data-naos-node=\"node0\""));
        assert!(result.template_html.contains("data-count=\"0\""));
        assert!(
            result
                .template_html
                .contains("<!--naos:text0-->Clicks: 0<!--/-->")
        );
        assert!(!result.template_html.contains("data-naos-text"));
        assert!(!result.template_html.contains("onClick"));
    }

    #[test]
    fn boolean_props_that_default_to_true_should_round_trip_false() {
        let source = r#"
            export function Kid({
              enabled = true,
              open = false,
              dense,
            }: { enabled?: boolean; open?: boolean; dense?: boolean } = {}) {
              return <button disabled={!enabled}>{String(enabled && open && dense)}</button>;
            }
        "#;

        let transformed = match transform_component_module(source, "kid.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };
        // HTML turns the prop off with `enabled="false"` (#287).
        assert_contains(&transformed.code, "enabled: true,");
        assert_contains(
            &transformed.code,
            "}, [__naosBooleanProp, __naosBooleanProp, __naosBooleanProp]);",
        );

        let render = |props: &str| match render_declarative_shadow_dom_module(
            source,
            "kid.wc.tsx",
            Some(props),
        ) {
            Ok(result) => result.html,
            Err(error) => panic!("DSD render failed: {error}"),
        };
        // A false prop that defaults to true needs `="false"` to hydrate as
        // false; one that defaults to false stays absent.
        assert!(
            render(r#"{"enabled":false,"open":false,"dense":false}"#)
                .starts_with("<x-kid enabled=\"false\">")
        );
        assert!(render("{}").starts_with("<x-kid enabled=\"true\">"));
        // `null` keeps the default, as it does for a Naos parent.
        assert!(render(r#"{"enabled":null,"open":null}"#).starts_with("<x-kid enabled=\"true\">"));
        assert!(
            render(r#"{"enabled":true,"open":true}"#)
                .starts_with("<x-kid enabled=\"true\" open=\"true\">")
        );

        // The client reads a default in module scope, so a state of the same
        // name must not make it look false.
        let shadowed = r#"
            const open = true;
            export function Panel({ modal = open }: { modal?: boolean } = {}) {
              const open = state(false);
              return <div>{String(modal && open())}</div>;
            }
        "#;
        let html = match render_declarative_shadow_dom_module(
            shadowed,
            "panel.wc.tsx",
            Some(r#"{"modal":false}"#),
        ) {
            Ok(result) => result.html,
            Err(error) => panic!("DSD render failed: {error}"),
        };
        assert!(html.starts_with("<x-panel modal=\"false\">"), "{html}");

        // A type-only wrapper around a literal default is erased on the
        // client, so DSD reads the literal.
        let wrapped = r#"
            export function Chip({
              enabled = true as const,
              count = 3!,
            }: { enabled?: boolean; count?: number } = {}) {
              return <b>{String(enabled)}:{count}</b>;
            }
        "#;
        let render_wrapped = |props: &str| match render_declarative_shadow_dom_module(
            wrapped,
            "chip.wc.tsx",
            Some(props),
        ) {
            Ok(result) => result.html,
            Err(error) => panic!("DSD render failed: {error}"),
        };
        let html = render_wrapped("{}");
        assert!(
            html.starts_with("<x-chip enabled=\"true\" count=\"3\">")
                && html.contains("<!--naos:text2-->3<!--/-->"),
            "{html}"
        );
        assert!(render_wrapped(r#"{"enabled":false}"#).starts_with("<x-chip enabled=\"false\""));
    }

    #[test]
    fn attribute_parsing_should_keep_a_default_that_contains_new_value() {
        let result = transform_component_module(
            r#"
            export function Probe({ mode = "newValue", hint = "a newValue b" }: { mode?: string; hint?: string }) {
              return <p title={hint}>{mode}</p>;
            }
            "#,
            "probe.wc.tsx",
        )
        .expect("component should transform");

        assert_contains(&result.code, "mode: \"newValue\",");
        assert_contains(&result.code, "hint: \"a newValue b\",");
        assert_contains(&result.code, "}, [__naosStringProp, __naosStringProp]);");
    }

    #[test]
    fn number_props_should_parse_missing_and_blank_attributes_as_the_default() {
        let source = r#"
            export function Delay({ delay = 300 }: { delay?: number } = {}) {
              return <span>{delay}</span>;
            }
        "#;

        let result = match transform_component_module(source, "delay.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(
            &result.code,
            "    delay: 300,\n  },\n}, [__naosNumberProp]);",
        );
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_serialize_resolved_inline_css() {
        let source = r#"
            import { type ComponentOptions } from "@naos-ui/core";
            import css from "./counter.css?inline";

            export const options = {
              styles: [css],
            } satisfies ComponentOptions;

            export function Counter() {
              return <button>Count</button>;
            }
        "#;

        let result = match render_declarative_shadow_dom_module_with_inline_styles(
            source,
            "counter.wc.tsx",
            None,
            Some(r#"{"css":":host { display: block; }"}"#),
        ) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert!(
            result
                .template_html
                .contains("<style data-naos-style>:host { display: block; }</style>")
        );
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_serialize_switch_match_control_flow() {
        let source = r#"
            import { Match, Switch, state } from "@naos-ui/core";

            export function StatusPanel() {
              const loading = state(false);
              const failed = state(false);

              return (
                <section>
                  <Switch>
                    <Match when={loading()}>
                      <p>Loading</p>
                    </Match>
                    <Match when={failed()}>
                      <p>Error</p>
                    </Match>
                    <Match>
                      <p>Ready</p>
                    </Match>
                  </Switch>
                </section>
              );
            }
        "#;

        let result = match render_declarative_shadow_dom_module(source, "status-panel.wc.tsx", None)
        {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert!(
            result
                .template_html
                .contains("data-naos-control=\"switch\"")
        );
        assert!(
            result
                .template_html
                .contains("<span style=\"display: none\" data-naos-node=\"node1Match0\" hidden>")
        );
        assert!(
            result
                .template_html
                .contains("<span style=\"display: none\" data-naos-node=\"node1Match1\" hidden>")
        );
        assert!(
            result
                .template_html
                .contains("<span style=\"display: contents\" data-naos-node=\"node1Match2\">")
        );
        assert!(result.template_html.contains(">Ready<"));
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_mark_unsupported_dynamic_values() {
        let source = r#"
            import { computed, state } from "@naos-ui/core";

            export function Counter({ label = "Count" }: CounterProps = {}) {
              const count = state(0);
              const text = computed(() => `${label}: ${count()}`);

              return <button>{text()}</button>;
            }
        "#;

        let result = match render_declarative_shadow_dom_module(source, "counter.wc.tsx", None) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert!(result.template_html.contains("<!--naos:text0--><!--/-->"));
        assert!(!result.template_html.contains("Count: 0"));
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_evaluate_literal_initial_values() {
        let source = r#"
            import { state } from "@naos-ui/core";

            export function Snapshot({ label = "Count" }: SnapshotProps = {}) {
              const items = state(["A", label]);
              const meta = state({ name: label, count: 0 });
              const unsupported = state(makeValue());

              return (
                <section data-items={items()} data-meta={meta()}>
                  {`${label}: ${items()}`}
                  {unsupported()}
                </section>
              );
            }
        "#;

        let result = match render_declarative_shadow_dom_module(source, "snapshot.wc.tsx", None) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        // Values print the way the client writes them, with `String(value)`
        // (#235), not as JSON.
        assert!(
            result.template_html.contains("data-items=\"A,Count\""),
            "{}",
            result.template_html
        );
        assert!(
            result
                .template_html
                .contains("data-meta=\"[object Object]\""),
            "{}",
            result.template_html
        );
        assert!(result.template_html.contains("Count: A,Count"));
        assert!(result.template_html.contains("<!--naos:text1--><!--/-->"));
    }

    const PRIMITIVE_CONTRACT_SOURCE: &str = r#"
        import { Show, computed, event, on, state, type ComponentOptions } from "@naos-ui/core";
        import css from "./toggle.css?inline";

        export const options = {
          styles: [css],
        } satisfies ComponentOptions;

        export function Toggle({ label = "Power", disabled = false }: ToggleProps = {}) {
          const pressed = state(false);
          const stateLabel = computed(() => pressed() ? "On" : "Off");
          const indicators = computed(() => pressed() ? ["Pressed", "Active"] : ["Idle"]);
          const changed = event<boolean>("toggle-change");

          return (
            <button
              part="root control"
              data-state={pressed() ? "on" : "off"}
              data-disabled={disabled || undefined}
              aria-pressed={pressed()}
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                pressed.update((value) => !value);
                changed.emit(pressed());
              }}
            >
              <span part="label">{label}</span>
              <Show when={pressed()} fallback={<span part="indicator">Off</span>}>
                <span part="indicator">{stateLabel()}</span>
              </Show>
              {indicators().map((item, index) => (
                <span key={item} part="indicator" data-index={index}>
                  {item}
                </span>
              ))}
              <slot />
            </button>
          );
        }
    "#;

    #[test]
    fn generated_custom_element_contract_should_cover_primitive_public_surface() {
        let result = match transform_component_module(PRIMITIVE_CONTRACT_SOURCE, "toggle.wc.tsx") {
            Ok(result) => result,
            Err(error) => panic!("transform failed: {error}"),
        };

        assert_contains(
            &result.code,
            "class ToggleElement extends __naosElementBase()",
        );
        assert_contains(
            &result.code,
            "__naosDefineComponent(\"x-toggle\", ToggleElement, { packageName: ",
        );
        assert_contains(&result.code, "}, [__naosStringProp, __naosBooleanProp]);");
        assert_contains(
            &result.code,
            "__naosDefineProps(ToggleElement, __naosComponentSpec);",
        );
        assert_contains(&result.code, "\"part\", \"root control\"");
        assert_contains(&result.code, "setAttr as __naosSetAttr");
        assert_contains(&result.code, "__naosSetAttr(this.#node0, \"data-state\",");
        assert_contains(&result.code, "__naosSetAttr(this.#node0, \"aria-pressed\",");
        assert_contains(&result.code, "__naosEl(\"slot\"");
        assert_contains(
            &result.code,
            "#emit0(detail) { __naosDispatchEmitter(this, \"toggle-change\", detail); }",
        );
        assert_contains(
            &result.code,
            "const __naosComponentStyles = __naosLazySheet([css]);",
        );
        assert_contains(&result.code, "styles: __naosComponentStyles,");
    }

    #[test]
    fn generated_dsd_contract_should_cover_static_output_and_internal_markers() {
        let result = match render_declarative_shadow_dom_module_with_inline_styles(
            PRIMITIVE_CONTRACT_SOURCE,
            "toggle.wc.tsx",
            Some(r#"{"label":"Power"}"#),
            Some(r#"{"css":":host { display: inline-block; }"}"#),
        ) {
            Ok(result) => result,
            Err(error) => panic!("DSD render failed: {error}"),
        };

        assert_eq!(result.tag_name, "x-toggle");
        assert_eq!(result.class_name, "ToggleElement");
        assert_eq!(result.export_name.as_deref(), Some("Toggle"));
        assert!(result.uses_declarative_shadow_dom);
        assert!(result.html.starts_with("<x-toggle label=\"Power\">"));
        assert_contains(&result.template_html, "<template shadowrootmode=\"open\">");
        assert_contains(
            &result.template_html,
            "<style data-naos-style>:host { display: inline-block; }</style>",
        );
        assert_contains(&result.template_html, "part=\"root control\"");
        assert_contains(&result.template_html, "data-state=\"off\"");
        assert_contains(&result.template_html, "aria-pressed=\"false\"");
        // The static slot is never read after mount: no marker (#452).
        assert_contains(&result.template_html, "<slot></slot>");
        assert_contains(&result.template_html, "data-naos-root=\"\"");
        assert_contains(&result.template_html, "data-naos-node=\"node0\"");
        assert_contains(&result.template_html, "<!--naos:text0-->Power<!--/-->");
        assert_not_contains(&result.template_html, "data-naos-text");
        assert_contains(&result.template_html, "data-naos-control=\"show\"");
        assert_contains(&result.template_html, "data-naos-control=\"for\"");
        assert_not_contains(&result.template_html, "addEventListener");
        assert_not_contains(&result.template_html, "toggle-change");
        assert_not_contains(&result.template_html, "CustomEvent");
    }

    #[test]
    fn render_declarative_shadow_dom_module_should_reject_non_object_props() {
        let source = r#"
            export function Counter() {
              return <button>Count</button>;
            }
        "#;

        let error = render_declarative_shadow_dom_module(source, "counter.wc.tsx", Some("[]"))
            .expect_err("non-object props should be rejected");

        assert!(error.to_string().contains("DSD prerender props"));
    }

    /// The generated `update()` method body, for assertions about its guards.
    fn generated_update_method(code: &str) -> &str {
        let start = code
            .find("    update(__naosInstance, dirty")
            .expect("generated update method");
        let end = code[start..]
            .find("\n    },\n")
            .map_or(code.len(), |end| start + end);
        &code[start..end]
    }

    fn assert_contains(haystack: &str, needle: &str) {
        assert!(
            haystack.contains(needle),
            "expected `{needle}` in:\n{haystack}"
        );
    }

    fn assert_not_contains(haystack: &str, needle: &str) {
        assert!(
            !haystack.contains(needle),
            "expected generated output not to contain `{needle}`"
        );
    }

    fn occurrence_count(haystack: &str, needle: &str) -> usize {
        haystack.match_indices(needle).count()
    }

    #[test]
    fn location_for_span_should_resolve_one_based_lines_and_columns() {
        let source = "const a = 1\nconst bug = 2\n";
        let loc = location_for_span(source, DiagnosticSpan { start: 18, end: 21 })
            .expect("span should resolve");
        assert_eq!((loc.start_line, loc.start_column), (2, 7));
        assert_eq!((loc.end_line, loc.end_column), (2, 10));
    }

    #[test]
    fn location_for_span_should_count_columns_in_characters() {
        let source = "const \u{fc} = 1\n";
        let one_offset = source.find('1').expect("literal");
        let loc = location_for_span(
            source,
            DiagnosticSpan {
                start: one_offset,
                end: one_offset + 1,
            },
        )
        .expect("span should resolve");
        assert_eq!((loc.start_line, loc.start_column), (1, 11));
    }

    #[test]
    fn location_for_span_should_reject_out_of_bounds_spans() {
        assert!(location_for_span("short", DiagnosticSpan { start: 3, end: 99 }).is_none());
    }

    #[test]
    fn transform_diagnostics_should_resolve_line_and_column_from_source() {
        let source = "import { state } from \"@naos-ui/core\"\n\nexport function Probe() {\n  const ready = state(false)\n  return (\n    <section>\n      {ready() ? <b>Y</b> : <b>N</b>}\n    </section>\n  )\n}\n";
        let error =
            transform_component_module_with_package(source, "probe.wc.tsx", &test_package())
                .expect_err("conditional JSX should be rejected");
        let diagnostic = &error.diagnostics_with_source("probe.wc.tsx", Some(source))[0];
        let loc = diagnostic
            .loc
            .expect("diagnostic should resolve a location");
        // Points at the conditional expression itself, not at the enclosing
        // <section> one line above it (#446).
        assert_eq!((loc.start_line, loc.start_column), (7, 8));
        assert_eq!(
            diagnostic.code, DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
            "{diagnostic:?}"
        );
    }

    #[test]
    fn conditional_jsx_diagnostics_should_point_at_the_expression_in_every_backend() {
        // The ternary sits three lines below the <main> that encloses it (#446).
        let source = "import { state } from \"@naos-ui/core\"\n\nexport function Probe() {\n  const open = state(false)\n  return (\n    <main>\n      <p>\n        intro\n        {open() && <b>Y</b>}\n      </p>\n    </main>\n  )\n}\n";
        let conditional = source.find("open() &&").expect("conditional");
        for backend in [
            DomBackend::Imperative,
            DomBackend::Template,
            DomBackend::Auto,
        ] {
            let error = transform_component_module_with_dom_backend_with_package(
                source,
                "probe.wc.tsx",
                &test_package(),
                backend,
            )
            .expect_err("conditional JSX should be rejected");
            let diagnostic = &error.diagnostics_with_source("probe.wc.tsx", Some(source))[0];
            assert_eq!(diagnostic.code, DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX);
            assert_eq!(
                diagnostic.span.map(|span| span.start),
                Some(conditional),
                "{backend:?}"
            );
            let loc = diagnostic.loc.expect("location");
            assert_eq!((loc.start_line, loc.start_column), (9, 10), "{backend:?}");
        }
        let error = render_declarative_shadow_dom_module_with_package(
            source,
            "probe.wc.tsx",
            &test_package(),
            None,
        )
        .expect_err("DSD should reject conditional JSX too");
        assert_eq!(
            error.diagnostics("probe.wc.tsx")[0]
                .span
                .map(|span| span.start),
            Some(conditional)
        );
    }

    #[test]
    fn nesting_guard_should_stop_on_chains_the_parser_builds_in_a_loop() {
        // OXC parses dotted type names iteratively, so in release builds only
        // the guard would recurse through them and it must stop at the limit
        // on a default test-thread stack. In debug builds, OXC 0.164 runs a
        // recursive `#[cfg(debug_assertions)]` pointer-check walk inside
        // `Parser::parse()`, which needs a larger stack for a 100k-level chain.
        let run = || {
            let chain = ".B".repeat(100_000);
            for source in [
                format!("type T = A{chain}\nexport function C() {{\n  return <p />\n}}\n"),
                format!(
                    "type T = import(\"m\").A{chain}\nexport function C() {{\n  return <p />\n}}\n"
                ),
            ] {
                let error = transform_component_module(&source, "chain.wc.tsx")
                    .expect_err("a 100k-level chain should be rejected");
                assert_eq!(
                    error.diagnostics("chain.wc.tsx")[0].code,
                    "NAOS_NESTING_TOO_DEEP"
                );
            }
        };
        #[cfg(debug_assertions)]
        {
            let outcome = std::thread::Builder::new()
                .stack_size(256 * 1024 * 1024)
                .spawn(run)
                .expect("test thread should start")
                .join();
            if let Err(panic) = outcome {
                std::panic::resume_unwind(panic);
            }
        }
        #[cfg(not(debug_assertions))]
        run();
    }

    #[test]
    fn list_row_diagnostics_should_keep_their_own_code_and_span() {
        // Errors inside a list row used to be replaced by a generic "must
        // return a JSX element expression" error on the whole callback.
        let source = "import { For } from \"@naos-ui/core\"\n\nexport function Probe({ items = [] as Array<{ id: string; on: boolean }> }) {\n  return (\n    <ul>\n      <For each={items}>\n        {(item) => <li key={item.id}>{item.on ? <b>Y</b> : <i>N</i>}</li>}\n      </For>\n    </ul>\n  )\n}\n";
        let error = transform_component_module(source, "probe.wc.tsx")
            .expect_err("conditional JSX in a row should be rejected");
        let diagnostic = &error.diagnostics("probe.wc.tsx")[0];
        assert_eq!(
            diagnostic.code, DIAGNOSTIC_CODE_UNSUPPORTED_CONDITIONAL_JSX,
            "{diagnostic:?}"
        );
        assert_eq!(
            diagnostic.span.map(|span| span.start),
            source.find("item.on ?"),
            "{diagnostic:?}"
        );

        let not_an_element = source.replace(
            "<li key={item.id}>{item.on ? <b>Y</b> : <i>N</i>}</li>",
            "item.id",
        );
        let error = transform_component_module(&not_an_element, "probe.wc.tsx")
            .expect_err("a row that is not an element should be rejected");
        let diagnostic = &error.diagnostics("probe.wc.tsx")[0];
        assert_eq!(diagnostic.code, DIAGNOSTIC_CODE_UNSUPPORTED_LIST_RENDERER);
        assert!(
            diagnostic
                .message
                .contains("must return a JSX element expression"),
            "{diagnostic:?}"
        );
    }

    #[test]
    fn jsx_expression_child_diagnostics_should_point_at_the_expression() {
        let source = "export function Probe() {\n  return (\n    <ul>\n      {[<li>a</li>]}\n    </ul>\n  )\n}\n";
        let error = transform_component_module(source, "probe.wc.tsx")
            .expect_err("JSX arrays should be rejected");
        let diagnostic = &error.diagnostics_with_source("probe.wc.tsx", Some(source))[0];
        assert!(
            diagnostic.message.contains("JSX expression children"),
            "{diagnostic:?}"
        );
        let loc = diagnostic.loc.expect("location");
        assert_eq!((loc.start_line, loc.start_column), (4, 8));
    }

    #[test]
    fn parse_errors_should_report_each_error_with_its_location() {
        // #368: OXC's spans and help text used to be joined into one message.
        let source = "export function C() {\n  const x = ;\n  return <p>hi</p>\n}\n";
        let error = transform_component_module(source, "broken.wc.tsx")
            .expect_err("invalid syntax should be rejected");
        let diagnostics = error.diagnostics_with_source("broken.wc.tsx", Some(source));
        assert!(!diagnostics.is_empty());
        for diagnostic in &diagnostics {
            assert_eq!(diagnostic.code, "NAOS_PARSE_MODULE_SOURCE");
            assert_eq!(diagnostic.filename, "broken.wc.tsx");
            assert!(diagnostic.span.is_some(), "{diagnostic:?}");
        }
        let loc = diagnostics[0]
            .loc
            .expect("parse error should resolve a location");
        assert_eq!((loc.start_line, loc.start_column), (2, 13));
        assert_eq!(diagnostics[0].message, "Unexpected token");

        let two_errors = "export function C() {\n  return (\n    <div>\n      <p>x</span>\n      <b>y</i>\n    </div>\n  )\n}\n";
        let diagnostics = transform_component_module(two_errors, "broken.wc.tsx")
            .expect_err("mismatched closing tags should be rejected")
            .diagnostics_with_source("broken.wc.tsx", Some(two_errors));
        let lines = diagnostics
            .iter()
            .filter_map(|diagnostic| diagnostic.loc.map(|loc| loc.start_line))
            .collect::<Vec<_>>();
        assert_eq!(
            lines,
            [4, 5],
            "each parser error should get its own diagnostic"
        );
        assert!(diagnostics[0].message.contains("'p'"), "{diagnostics:?}");

        // OXC's help text becomes the hint.
        let trailing_comma =
            "function f(...rest,) {}\nexport function C() {\n  return <p>hi</p>\n}\n";
        let diagnostic = &transform_component_module(trailing_comma, "broken.wc.tsx")
            .expect_err("a trailing comma after a rest parameter should be rejected")
            .diagnostics_with_source("broken.wc.tsx", Some(trailing_comma))[0];
        assert_eq!(
            diagnostic.hint.as_deref(),
            Some("Remove the trailing comma here"),
            "{diagnostic:?}"
        );
        assert_eq!(diagnostic.loc.map(|loc| loc.start_line), Some(1));
    }

    #[test]
    fn diagnostics_should_link_to_their_catalog_row() {
        let error = transform_component_module(
            "export function C() {\n  return <>x</>\n}\n",
            "fragment.wc.tsx",
        )
        .expect_err("a fragment root should be rejected");
        let diagnostic = &error.diagnostics("fragment.wc.tsx")[0];
        assert_eq!(
            diagnostic.docs_url.as_deref(),
            Some(
                "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md#naos_unsupported_syntax"
            )
        );
        let json = serde_json::to_value(diagnostic).expect("diagnostic should serialize");
        assert!(json.get("docsUrl").is_some(), "{json}");
    }

    #[test]
    fn fragment_roots_should_report_a_span_and_a_concrete_fix() {
        let source = "export function C() {\n  return (\n    <>\n      <a />\n      <b />\n    </>\n  )\n}\n";
        let error = transform_component_module(source, "fragment.wc.tsx")
            .expect_err("a fragment root should be rejected");
        let diagnostic = &error.diagnostics_with_source("fragment.wc.tsx", Some(source))[0];
        assert!(
            diagnostic
                .hint
                .as_deref()
                .is_some_and(|hint| hint.contains("single root element")),
            "{diagnostic:?}"
        );
        assert!(
            !diagnostic
                .hint
                .as_deref()
                .unwrap_or_default()
                .contains("v0.1"),
            "{diagnostic:?}"
        );
        let loc = diagnostic
            .loc
            .expect("fragment root should resolve a location");
        assert_eq!((loc.start_line, loc.start_column), (3, 5));
    }

    #[test]
    fn deep_nesting_should_be_rejected_with_a_diagnostic() {
        // #330: every level recursed once in the parser, analysis, codegen,
        // and DSD rendering, so deep input overflowed the stack and killed
        // the Node process. Parsing still needs a big stack, as the binding
        // gives it.
        let outcome = std::thread::Builder::new()
            .stack_size(256 * 1024 * 1024)
            .spawn(|| {
                let markup = |depth: usize| {
                    format!(
                        "export function C() {{\n  return {}x{}\n}}\n",
                        "<div>".repeat(depth),
                        "</div>".repeat(depth)
                    )
                };
                let parens = format!(
                    "export function C() {{\n  const v = {}1{}\n  return <p>{{v}}</p>\n}}\n",
                    "(".repeat(5000),
                    ")".repeat(5000)
                );
                // Destructuring recurses outside expressions and statements.
                let destructuring = format!(
                    "export function C() {{\n  const {}x{} = [1]\n  return <p />\n}}\n",
                    "[".repeat(5000),
                    "]".repeat(5000)
                );
                let deep_markup = markup(5000);
                for source in [&deep_markup, &parens, &destructuring] {
                    let error = transform_component_module(source, "deep.wc.tsx")
                        .expect_err("deep nesting should be rejected");
                    let diagnostic = &error.diagnostics_with_source("deep.wc.tsx", Some(source))[0];
                    assert_eq!(diagnostic.code, "NAOS_NESTING_TOO_DEEP");
                    assert!(diagnostic.loc.is_some(), "{diagnostic:?}");
                    let dsd = render_declarative_shadow_dom_module_with_package(
                        source,
                        "deep.wc.tsx",
                        &test_package(),
                        None,
                    )
                    .expect_err("DSD should reject deep nesting too");
                    assert_eq!(
                        dsd.diagnostics("deep.wc.tsx")[0].code,
                        "NAOS_NESTING_TOO_DEEP"
                    );
                }
                // Realistic nesting still compiles.
                transform_component_module(&markup(200), "shallow.wc.tsx")
                    .expect("200 nested elements should compile");
            })
            .expect("test thread should start")
            .join();
        if let Err(panic) = outcome {
            std::panic::resume_unwind(panic);
        }
    }

    #[test]
    fn transform_component_module_should_lower_virtual_listbox_with_aria_and_structural_dirty() {
        let source = r#"
import { For, state } from "@naos-ui/core"

export function VirtualList({ items = [] }: { items?: Array<{ id: string; label: string }> } = {}) {
  const selected = state("")
  const isSelected = (id: string) => selected() === id

  return (
    <ul role="listbox" part="list">
      <For each={items} virtual={{ size: 32, overscan: 6, scroller: "self" }}>
        {(item) => (
          <li key={item.id} role="option" aria-selected={isSelected(item.id)}>
            {item.label}
          </li>
        )}
      </For>
    </ul>
  )
}
"#;
        let transformed =
            transform_component_module_with_package(source, "virtual-list.wc.tsx", &test_package())
                .expect("virtual listbox should transform");
        let js = &transformed.code;

        assert!(js.contains("markStructuralDirty as __naosMarkStructuralDirty"));
        assert!(js.contains("scheduleFlush as __naosScheduleFlush"));
        assert!(js.contains("lifecycleSignal as __naosLifecycleSignal"));
        assert!(js.contains("from \"@naos-ui/virtual\";"));
        assert!(js.contains("__naosVirtualFixedLayout(32)"));
        assert!(js.contains("scroller: \"self\""));
        assert!(js.contains("overscan: 6"));
        assert!(js.contains("    connected() {"));
        assert!(js.contains("__naosMarkStructuralDirty(this[__naosKernel], 4)"));
        assert!(js.contains("setAttribute(\"aria-setsize\""));
        assert!(js.contains("setAttribute(\"aria-posinset\""));
        assert!(js.contains("__naosVirtualResolveFocusedChild"));
        assert!(js.contains("__naosVirtualWatchPinnedFocusOut"));
        assert!(js.contains("__naosRegisterKeyedList"));
        // Components with virtual lists have connection-scoped observers and must not skip reconnect.
        assert!(!js.contains("connectedMoveCallback"));
    }

    #[test]
    fn transform_component_module_should_generate_table_aria_rowcount_and_header_rowindex() {
        let source = r#"
import { For } from "@naos-ui/core"

export function VirtualTable({ rows = [] }: { rows?: Array<{ id: string; name: string }> } = {}) {
  return (
    <table>
      <thead>
        <tr><th>Name</th></tr>
      </thead>
      <tbody>
        <For each={rows} virtual={{ size: 40 }}>
          {(row) => <tr key={row.id}><td>{row.name}</td></tr>}
        </For>
      </tbody>
    </table>
  )
}
"#;
        let transformed = transform_component_module_with_package(
            source,
            "virtual-table.wc.tsx",
            &test_package(),
        )
        .expect("virtual table should transform");
        let js = &transformed.code;

        assert!(js.contains("\"aria-rowindex\", \"1\"]"));
        assert!(js.contains(".setAttribute(\"aria-rowcount\", String(1 + "));
        assert!(js.contains(".setAttribute(\"aria-rowindex\", String(1 + "));
        assert!(!js.contains("aria-setsize"));
        assert!(!js.contains("aria-posinset"));
    }

    #[test]
    fn transform_component_module_should_support_explicit_header_rows_and_respect_authored_aria() {
        let slotted = r#"
import { For } from "@naos-ui/core"

export function SlottedTable({ rows = [] }: { rows?: Array<{ id: string; name: string }> } = {}) {
  return (
    <div role="grid">
      <slot name="header" />
      <div role="rowgroup">
        <For each={rows} virtual={{ size: 40, headerRows: 2 }}>
          {(row) => <div key={row.id} role="row">{row.name}</div>}
        </For>
      </div>
    </div>
  )
}
"#;
        let transformed = transform_component_module_with_package(
            slotted,
            "slotted-table.wc.tsx",
            &test_package(),
        )
        .expect("slotted grid with headerRows should transform");
        assert!(
            transformed
                .code
                .contains(".setAttribute(\"aria-rowcount\", String(2 + ")
        );
        assert!(
            transformed
                .code
                .contains(".setAttribute(\"aria-rowindex\", String(2 + ")
        );

        let authored = r#"
import { For } from "@naos-ui/core"

export function CustomAriaList({ items = [] }: { items?: Array<{ id: string; label: string }> } = {}) {
  return (
    <ul role="listbox">
      <For each={items} virtual={{ size: 32 }}>
        {(item, index) => (
          <li key={item.id} role="option" aria-posinset={index + 10}>
            {item.label}
          </li>
        )}
      </For>
    </ul>
  )
}
"#;
        let transformed = transform_component_module_with_package(
            authored,
            "custom-aria.wc.tsx",
            &test_package(),
        )
        .expect("custom aria list should transform");
        // Generated aria-setsize stays, authored aria-posinset is not overwritten by virtual codegen.
        assert!(transformed.code.contains("__vSetSize"));
        assert!(!transformed.code.contains("__vPosInSet"));
    }

    #[test]
    fn transform_component_module_should_lower_measured_window_and_chat_anchor_lists() {
        let measured_window = r#"
import { For } from "@naos-ui/core"

export function Feed({ posts = [] }: { posts?: Array<{ id: string; body: string }> } = {}) {
  return (
    <ul role="list">
      <For each={posts} virtual={{ estimate: 72, scroller: "window", anchor: "end" }}>
        {(post) => <li key={post.id}>{post.body}</li>}
      </For>
    </ul>
  )
}
"#;
        let transformed = transform_component_module_with_package(
            measured_window,
            "feed.wc.tsx",
            &test_package(),
        )
        .expect("measured window list should transform");
        let js = &transformed.code;

        assert!(js.contains("measuredLayout as __naosVirtualMeasuredLayout"));
        assert!(js.contains("windowDriver as __naosVirtualWindowDriver"));
        assert!(!js.contains("fixedLayout"));
        assert!(!js.contains("containerDriver"));
        assert!(js.contains("__naosVirtualMeasuredLayout(72)"));
        assert!(js.contains("anchor: \"end\""));
        assert!(js.contains(".observeRow("));
        assert!(js.contains(".unobserveRow("));
        assert!(js.contains("syncItems as __naosVirtualSyncItems"));
        assert!(!js.contains("shiftNext"));
        assert!(!js.contains("naos.virtual\""));

        // Bare `virtual` defaults to measuredLayout(32) + containerDriver("parent").
        let bare = r#"
import { For } from "@naos-ui/core"

export function BareVirtual({ items = [] }: { items?: string[] } = {}) {
  return (
    <ul role="list">
      <For each={items} virtual>
        {(item) => <li key={item}>{item}</li>}
      </For>
    </ul>
  )
}
"#;
        let bare_js = transform_component_module_with_package(bare, "bare.wc.tsx", &test_package())
            .expect("bare virtual should transform")
            .code;
        assert!(bare_js.contains("__naosVirtualMeasuredLayout(32)"));
        assert!(bare_js.contains("scroller: \"parent\""));
        assert!(!bare_js.contains("fixedLayout"));
    }

    #[test]
    fn transform_component_module_should_sync_each_virtual_list_with_its_previous_items() {
        let authored = r#"
import { For } from "@naos-ui/core"

type Row = { id: string }

export function Lists({ a = [], b = [] }: { a?: Row[]; b?: Row[] } = {}) {
  return (
    <div>
      <ul><For each={a} virtual={{ size: 32 }}>{(row) => <li key={row.id}>{row.id}</li>}</For></ul>
      <ul><For each={b} virtual={{ estimate: 32 }}>{(item, at) => <li key={`${item.id}-b`}>{at}</li>}</For></ul>
    </div>
  )
}
"#;
        let js = transform_component_module_with_package(authored, "lists.wc.tsx", &test_package())
            .expect("two virtual lists should transform")
            .code;

        let calls: Vec<_> = js
            .lines()
            .filter(|line| line.contains("__naosVirtualSyncItems("))
            .collect();
        assert_eq!(calls.len(), 2);
        assert!(calls[0].contains("=> (row.id)"), "{}", calls[0]);
        assert!(
            calls[1].contains("(item, at) => (`${item.id}-b`)"),
            "{}",
            calls[1]
        );
        // Each list compares with its own previous items and remembers the new ones.
        let fields: Vec<_> = calls
            .iter()
            .map(|line| {
                let start = line.find("this.#").expect("previous items field");
                line[start..].split(',').next().expect("field")
            })
            .collect();
        assert_ne!(fields[0], fields[1]);
        for field in fields {
            assert!(js.contains(&format!("{} = [];", field.trim_start_matches("this."))));
            assert!(js.contains(&format!("{field} = ")));
        }
    }

    #[test]
    fn transform_component_module_should_reject_invalid_virtual_usages() {
        let cases = [
            (
                "dynamic options",
                r#"
import { For } from "@naos-ui/core"
export function Bad({ opts }: { opts?: { size: number } } = {}) {
  return <ul><For each={[]} virtual={opts}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "static options object literal",
            ),
            (
                "motion flip combo",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} motion="flip" virtual={{ size: 32 }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "combining `virtual` with `motion=\"flip\"`",
            ),
            (
                "both size and estimate",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ size: 32, estimate: 40 }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "cannot specify both `size` and `estimate`",
            ),
            (
                "non-positive estimate",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ estimate: 0 }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "must be a positive number.",
            ),
            (
                "invalid anchor",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ size: 32, anchor: "middle" }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "must be \"start\" or \"end\"",
            ),
            (
                "non-positive size",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ size: 0 }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "must be a positive number.",
            ),
            (
                "unknown container role",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <div><For each={[]} virtual={{ size: 32 }}>{(x) => <div key={x}>{x}</div>}</For></div>
}
"#,
                "Cannot determine ARIA list or grid semantics",
            ),
            (
                "slotted grid without headerRows",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return (
    <div role="grid">
      <slot name="header" />
      <div role="rowgroup">
        <For each={[]} virtual={{ size: 32 }}>{(x) => <div key={x} role="row">{x}</div>}</For>
      </div>
    </div>
  )
}
"#,
                "pass `headerRows`",
            ),
            (
                "scroller self with sibling",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return (
    <ul role="listbox">
      <li role="presentation">Header</li>
      <For each={[]} virtual={{ size: 32, scroller: "self" }}>{(x) => <li key={x}>{x}</li>}</For>
    </ul>
  )
}
"#,
                "sole child",
            ),
            (
                "headerRows on non-table",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ size: 32, headerRows: 1 }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "only supported inside table or grid containers",
            ),
            (
                "non-callable onRangeChange literal",
                r#"
import { For } from "@naos-ui/core"
export function Bad() {
  return <ul><For each={[]} virtual={{ size: 32, onRangeChange: "nope" }}>{(x) => <li key={x}>{x}</li>}</For></ul>
}
"#,
                "must be a function expression or callable reference",
            ),
        ];

        for (label, source, expected) in cases {
            let error =
                transform_component_module_with_package(source, "bad.wc.tsx", &test_package())
                    .expect_err(&format!("{label} should be rejected"));
            let message = error.to_string();
            assert!(
                message.contains(expected),
                "expected `{label}` error to contain `{expected}`, got `{message}`"
            );
        }
    }

    /// A virtual list in `container` with the given options, after `prelude`.
    fn virtual_list_source(prelude: &str, params: &str, setup: &str, options: &str) -> String {
        format!(
            r#"
import {{ For, computed, state }} from "@naos-ui/core"
{prelude}
export function VirtualRows({params}) {{
  {setup}
  return (
    <ul>
      <For each={{[1, 2, 3]}} virtual={{{{ {options} }}}}>
        {{(row) => <li key={{row}}>{{row}}</li>}}
      </For>
    </ul>
  )
}}
"#
        )
    }

    #[test]
    fn transform_component_module_should_read_virtual_numbers_from_module_constants() {
        let code = |prelude: &str, options: &str| {
            let source = virtual_list_source(prelude, "", "", options);
            transform_component_module_with_package(&source, "rows.wc.tsx", &test_package())
                .unwrap_or_else(|error| panic!("`{options}` should compile: {error}"))
                .code
        };

        // The constant and its import stay, and the option reads them at module scope.
        let imported = code(
            r#"import { GAP, type RowSize } from "./rows.ts"
import BASE from "./base.ts"
import * as sizes from "./sizes.ts"
export const ROW = 36"#,
            "size: (ROW as number) * 2 + GAP / BASE, overscan: sizes.OVERSCAN, scaled: { maxSize: -ROW }",
        );
        assert_contains(&imported, "import { GAP,");
        assert_contains(&imported, "import BASE from \"./base.ts\"");
        assert_contains(&imported, "import * as sizes from \"./sizes.ts\"");
        assert_contains(&imported, "export const ROW = 36;");
        let numbers = imported
            .lines()
            .find(|line| line.starts_with("const __naosVirtualNode1Numbers"))
            .expect("the options should be read at module scope")
            .replace(' ', "");
        assert_eq!(
            numbers,
            "const__naosVirtualNode1Numbers=()=>({size:(ROW)*2+GAP/BASE,overscan:sizes.OVERSCAN,maxSize:-ROW});"
        );
        assert_contains(
            &imported,
            "      this.#node1Numbers ??= __naosVirtualNode1Numbers();\n",
        );
        assert_contains(
            &imported,
            "__naosVirtualFixedLayout(this.#node1Numbers.size), scroller: \"parent\", overscan: this.#node1Numbers.overscan, maxScrollSize: this.#node1Numbers.maxSize,",
        );

        let shorthand = code("import { estimate } from \"./rows.ts\"", "estimate");
        assert_contains(
            &shorthand,
            "const __naosVirtualNode1Numbers = () => ({ estimate: estimate });\n",
        );

        // Only the statement with the component's options is dropped.
        let own_options = code("const options = 24\nexport const GAP = 4", "size: options");
        assert_contains(&own_options, "const options = 24;");
        assert_contains(&own_options, "({ size: options })");

        // A type has no value, so it can't hide the constant.
        for setup in ["type ROW = number", "interface ROW {}"] {
            let source = virtual_list_source("const ROW = 36", "", setup, "size: ROW");
            let code =
                transform_component_module_with_package(&source, "rows.wc.tsx", &test_package())
                    .unwrap_or_else(|error| panic!("`{setup}` should compile: {error}"))
                    .code;
            assert_contains(&code, "({ size: ROW })");
        }

        // `?inline` means a style sheet only for CSS.
        let inline = code("import { ROW } from \"./sizes.ts?inline\"", "size: ROW");
        assert_contains(&inline, "import { ROW } from \"./sizes.ts?inline\"");

        // Literals are computed and checked by the compiler, without generated constants.
        let literal = code("", "size: 2 * (10 + 8), overscan: 12 / 4");
        assert_contains(&literal, "__naosVirtualFixedLayout(36)");
        assert_contains(&literal, "overscan: 3,");
        assert!(!literal.contains("Numbers"), "{literal}");
    }

    #[test]
    fn transform_component_module_should_check_virtual_constants_in_development() {
        let source = virtual_list_source("const ROW = 36", "", "", "size: ROW, overscan: ROW");
        let code = |mode: crate::CompileMode| {
            crate::codegen::transform_component_module_with_mode(
                &source,
                "rows.wc.tsx",
                &test_package(),
                DomBackend::Auto,
                false,
                mode,
            )
            .expect("module constants should compile")
            .code
        };
        let read = "      this.#node1Numbers ??= __naosVirtualNode1Numbers();\n";
        let check = "__naosCheckVirtualNumbers(this.localName, this.#node1Numbers);\n";

        let development = code(crate::CompileMode::Development);
        assert_contains(
            &development,
            "checkVirtualNumbers as __naosCheckVirtualNumbers",
        );
        assert_contains(&development, &format!("{read}      {check}"));
        assert_contains(
            &code(crate::CompileMode::Auto),
            &format!("{read}      if (import.meta.env?.DEV ?? true) {check}"),
        );
        let production = code(crate::CompileMode::Production);
        assert_contains(&production, read);
        assert!(!production.contains("heckVirtualNumbers"), "{production}");
    }

    #[test]
    fn transform_component_module_should_reject_virtual_numbers_that_can_change() {
        let reject = |prelude: &str, params: &str, setup: &str, options: &str, reason: &str| {
            let source = virtual_list_source(prelude, params, setup, options);
            let error =
                transform_component_module_with_package(&source, "rows.wc.tsx", &test_package())
                    .expect_err(&format!("`{options}` with `{prelude}` should be rejected"))
                    .to_string();
            assert_contains(&error, reason);
            error
        };

        let prop = reject(
            "",
            "{ height = 3 }: { height?: number }",
            "",
            "estimate: height * 2",
            "`height` is declared in the component, so it can change later.",
        );
        assert_contains(
            &prop,
            "`virtual.estimate` is read once, when the list is created, so it must be a number, a module-level `const` or an import.",
        );
        reject(
            "",
            "",
            "const size = state(36)",
            "size",
            "`size` is declared in the component",
        );
        reject(
            "",
            "",
            "const height = state(36)",
            "size: height()",
            "The result of a call can be different every time.",
        );
        // A component binding hides the module constant of the same name.
        reject(
            "const ROW = 36",
            "{ height: ROW = 3 }: { height?: number }",
            "",
            "size: ROW",
            "`ROW` is declared in the component",
        );
        reject(
            "import { ROW } from \"./rows.ts\"",
            "",
            "const ROW = computed(() => 3)",
            "overscan: ROW",
            "`ROW` is declared in the component",
        );
        reject("let ROW = 36", "", "", "size: ROW", "`ROW` isn't a `const`");
        reject(
            "declare const ROW: number",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        reject(
            "import type { ROW } from \"./rows.ts\"",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        reject(
            "import { type ROW } from \"./rows.ts\"",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        // These imports don't reach the output, so the name would be undefined.
        reject(
            "import { ROW } from \"./row.wc\"",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        reject(
            "import ROW from \"./row.css?inline\"",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        reject(
            "import { ROW } from \"./row.css?inline&x\"",
            "",
            "",
            "size: ROW",
            "`ROW` isn't in the compiled module",
        );
        reject(
            "export const options = { define: true }",
            "",
            "",
            "size: options",
            "`options` isn't in the compiled module",
        );
        reject(
            "const SIZES = { row: 36 }",
            "",
            "",
            "size: SIZES.row",
            "The property `row` can change later",
        );
        reject(
            "import * as sizes from \"./sizes.ts\"",
            "",
            "",
            "size: sizes",
            "`sizes` is a whole module",
        );
        reject(
            "",
            "",
            "",
            "size: innerHeight",
            "`innerHeight` isn't a module-level `const` or an import",
        );
        reject(
            "const ROW = 36",
            "",
            "",
            "size: ROW > 3 ? 1 : 2",
            "Only `+`, `-`, `*` and `/` work here",
        );
        reject(
            "const ROW = 36",
            "",
            "",
            "size: ROW % 3",
            "Only `+`, `-`, `*` and `/` work here",
        );
        reject(
            "",
            "",
            "",
            "size: 36, scaled: { maxSize: \"big\" }",
            "`virtual.scaled.maxSize` is read once",
        );

        // Literals keep their static checks, also when the compiler has to compute them.
        for (options, expected) in [
            ("size: 0", "`virtual.size` must be a positive number."),
            ("size: -36", "`virtual.size` must be a positive number."),
            ("size: 36 - 36", "`virtual.size` must be a positive number."),
            ("size: 1 / 0", "`virtual.size` must be a positive number."),
            (
                "size: 36, overscan: 1.5",
                "`virtual.overscan` must be a non-negative integer.",
            ),
            (
                "size: 36, overscan: 5 / 2",
                "`virtual.overscan` must be a non-negative integer.",
            ),
            (
                "size: 36, headerRows: -1",
                "`virtual.headerRows` must be a non-negative integer.",
            ),
            (
                "size: 36, scaled: { maxSize: 0 }",
                "`virtual.scaled.maxSize` must be a positive number.",
            ),
        ] {
            reject("", "", "", options, expected);
        }
    }

    #[test]
    fn transform_component_module_should_offset_virtual_table_rows_by_a_module_constant() {
        // `dirty` is also the name of a generated parameter.
        let source = r#"
import { For } from "@naos-ui/core"
const dirty = 1

export function OrderRows() {
  return (
    <table>
      <slot name="header" />
      <tbody>
        <For each={[1, 2, 3]} virtual={{ size: 36, headerRows: dirty + 1 }}>
          {(row) => <tr key={row}><td>{row}</td></tr>}
        </For>
      </tbody>
    </table>
  )
}
"#;
        let code =
            transform_component_module_with_package(source, "order-rows.wc.tsx", &test_package())
                .expect("headerRows should accept a module constant")
                .code;
        let name = "this.#node3Numbers.headerRows";
        assert_contains(
            &code,
            "const __naosVirtualNode3Numbers = () => ({ headerRows: dirty + 1 });\n",
        );
        assert_contains(
            &code,
            &format!("setAttribute(\"aria-rowcount\", String({name} + node3Items.length));"),
        );
        assert_contains(
            &code,
            &format!("setAttribute(\"aria-rowindex\", String({name} + node3Index + 1));"),
        );
    }

    /// Compiles a virtual list in `container`, a JSX element with a `$` for the
    /// list. The prerenderer has to accept and reject the same containers.
    fn compile_virtual_container(container: &str, row: &str) -> CompilerResult<String> {
        compile_virtual_container_with(container, row, "size: 36")
    }

    fn compile_virtual_container_with(
        container: &str,
        row: &str,
        options: &str,
    ) -> CompilerResult<String> {
        let list =
            format!("<For each={{[1, 2, 3]}} virtual={{{{ {options} }}}}>{{(id) => {row}}}</For>");
        let source = format!(
            r#"
import {{ For, Show }} from "@naos-ui/core"
import {{ Post }} from "./post.wc"
export function VirtualRows({{ role = "article", extra }}: {{ role?: string; extra?: object }}) {{
  return {}
}}
"#,
            container.replace('$', &list)
        );
        let compiled =
            transform_component_module_with_package(&source, "rows.wc.tsx", &test_package())
                .map(|result| result.code);
        let prerendered = render_declarative_shadow_dom_module(&source, "rows.wc.tsx", None);
        assert_eq!(
            compiled.as_ref().err().map(ToString::to_string),
            prerendered.err().map(|error| error.to_string()),
            "{container} {row}"
        );
        compiled
    }

    #[test]
    fn transform_component_module_should_position_virtual_feed_articles() {
        let feed = r#"<section role="feed">$</section>"#;
        for row in [
            "<article key={id}>{id}</article>",
            r#"<div key={id} role="article">{id}</div>"#,
            r#"<div key={id} role={"article"}>{id}</div>"#,
            r#"<div key={id} role="article group">{id}</div>"#,
            // The compiler can't see these roles.
            "<div key={id} role={role}>{id}</div>",
            "<div key={id} {...extra}>{id}</div>",
            "<Post key={id} />",
            "<my-post key={id} />",
        ] {
            let code = compile_virtual_container(feed, row)
                .unwrap_or_else(|error| panic!("`{row}` should compile in a feed: {error}"));
            assert_contains(&code, "setAttribute(\"aria-setsize\"");
            assert_contains(&code, "setAttribute(\"aria-posinset\"");
        }

        // The first role counts, and an expression with a string is a string.
        for container in [
            r#"<section role={"feed"}>$</section>"#,
            r#"<section role="feed list">$</section>"#,
        ] {
            compile_virtual_container(container, "<article key={id}>{id}</article>")
                .unwrap_or_else(|error| panic!("`{container}` is a feed: {error}"));
        }

        // `-1` means that the total isn't known.
        let unknown_total = compile_virtual_container(
            feed,
            r#"<article key={id} aria-setsize="-1">{id}</article>"#,
        )
        .expect("a feed with an unknown total should compile");
        assert!(!unknown_total.contains("setAttribute(\"aria-setsize\""));
        assert_contains(&unknown_total, "setAttribute(\"aria-posinset\"");

        for (container, row) in [
            (feed, "<div key={id}>{id}</div>"),
            (feed, r#"<article key={id} role="listitem">{id}</article>"#),
            (feed, r#"<article key={id} role={"button"}>{id}</article>"#),
            (feed, r#"<div key={id} role="group article">{id}</div>"#),
            (r#"<ul role="feed">$</ul>"#, "<li key={id}>{id}</li>"),
        ] {
            let error = compile_virtual_container(container, row)
                .expect_err(&format!("`{row}` is no article"));
            assert_contains(&error.to_string(), "contains only articles");
        }
    }

    #[test]
    fn transform_component_module_should_reject_virtual_lists_in_a_log() {
        let row = "<li key={id}>{id}</li>";
        for container in [
            r#"<div role="log">$</div>"#,
            r#"<ul role="log">$</ul>"#,
            r#"<ul role={"log"}>$</ul>"#,
            r#"<ul role="log list">$</ul>"#,
            r#"<div role="log"><p>Today</p><ul>$</ul></div>"#,
            r#"<div role="log"><table><tbody>$</tbody></table></div>"#,
        ] {
            let error = compile_virtual_container(container, row)
                .expect_err(&format!("`{container}` should be rejected"));
            assert_contains(&error.to_string(), "can't be inside `role=\"log\"`");
        }
        compile_virtual_container(
            r#"<section><ul>$</ul><div role="log"></div></section>"#,
            row,
        )
        .expect("a separate log next to the list should compile");
    }

    #[test]
    fn transform_component_module_should_position_virtual_rows_in_a_menu_element() {
        let code = compile_virtual_container("<menu>$</menu>", "<li key={id}>{id}</li>")
            .expect("`<menu>` is a list element");
        assert_contains(&code, "setAttribute(\"aria-setsize\"");
        assert_contains(&code, "setAttribute(\"aria-posinset\"");
    }

    #[test]
    fn transform_component_module_should_lower_a_horizontal_virtual_list() {
        let compile = |options: &str, mode: crate::CompileMode| {
            crate::codegen::transform_component_module_with_mode(
                &virtual_list_source("const WIDTH = 160", "", "", options),
                "virtual-rows.wc.tsx",
                &test_package(),
                DomBackend::Auto,
                false,
                mode,
            )
            .expect("a horizontal virtual list should compile")
            .code
        };
        let horizontal = "size: WIDTH, axis: \"horizontal\", scroller: \"self\"";
        let code = compile(horizontal, crate::CompileMode::Development);
        for expected in [
            "scaledContainerDriver as __naosVirtualScaledContainerDriver, syncItems as __naosVirtualSyncItems, syncHorizontalSpacer as __naosVirtualSyncHorizontalSpacer, watchPinnedFocusOut",
            "__naosVirtualScaledContainerDriver(this.#node1, { layout: __naosVirtualFixedLayout(this.#node1Numbers.size), scroller: \"self\", axis: \"horizontal\", signal:",
            "__naosVirtualSyncHorizontalSpacer(this.#node1,",
            "\n          __naosCheckHorizontalList(this.localName, this.#node1, node1Driver.scroller, this.#node1Numbers.size);",
        ] {
            assert_contains(&code, expected);
        }
        // No vertical driver or spacer comes along, and jumps need a `ref`.
        for unexpected in [
            " containerDriver as",
            "VirtualSyncSpacer",
            "HorizontalScrollOffset",
        ] {
            assert!(!code.contains(unexpected), "{unexpected}: {code}");
        }
        let production = compile(horizontal, crate::CompileMode::Production);
        assert!(!production.contains("CheckHorizontalList"), "{production}");
        assert_contains(
            &compile(horizontal, crate::CompileMode::Auto),
            "if (import.meta.env?.DEV ?? true) __naosCheckHorizontalList(",
        );

        // Horizontal lists scale anyway. `maxSize` changes the limit.
        for (scaled, limit) in [
            ("true", ""),
            ("{ maxSize: 8000000 }", " maxScrollSize: 8000000,"),
        ] {
            let options = format!("estimate: 80, axis: \"horizontal\", scaled: {scaled}");
            assert_contains(
                &compile(&options, crate::CompileMode::Production),
                &format!(
                    "__naosVirtualMeasuredLayout(80), scroller: \"parent\", axis: \"horizontal\",{limit} signal:"
                ),
            );
        }

        // The default can be written out, and generates the same code.
        assert_eq!(
            compile("size: WIDTH, axis: \"vertical\"", crate::CompileMode::Auto),
            compile("size: WIDTH", crate::CompileMode::Auto),
        );
    }

    #[test]
    fn transform_component_module_should_lower_virtual_lists_of_both_axes() {
        let list = |options: &str| {
            format!(
                "<ul><For each={{[1, 2, 3]}} virtual={{{{ size: 36, {options} }}}}>{{(id) => <li key={{id}}>{{id}}</li>}}</For></ul>"
            )
        };
        let source = format!(
            r#"
import {{ For, type VirtualListHandle }} from "@naos-ui/core"

export function BothAxes() {{
  let across = null as VirtualListHandle | null
  let down = null as VirtualListHandle | null
  return <div>{}{}</div>
}}
"#,
            list("axis: \"horizontal\", scroller: \"self\", ref: across"),
            list("scroller: \"self\", ref: down"),
        );
        let code =
            transform_component_module_with_package(&source, "both-axes.wc.tsx", &test_package())
                .expect("lists of both axes should compile")
                .code;
        for expected in [
            "this.#node2Virtual = __naosVirtualScaledContainerDriver(",
            "this.#node2Jump = [index, options], __naosHorizontalScrollOffset)",
            "node2Items.length, __naosHorizontalScrollOffset))",
            "__naosVirtualSyncHorizontalSpacer(this.#node2,",
            "this.#node4Virtual = __naosVirtualContainerDriver(",
            "this.#node4Jump = [index, options]) }",
            "node4Items.length)) {",
            "__naosVirtualSyncSpacer(this.#node4,",
        ] {
            assert_contains(&code, expected);
        }
        assert_eq!(code.matches("__naosCheckHorizontalList(").count(), 1);
    }

    #[test]
    fn transform_component_module_should_reject_invalid_horizontal_virtual_lists() {
        for (options, message) in [
            (
                "size: 36, axis: \"x\"",
                "`virtual.axis` must be \"vertical\" or \"horizontal\".",
            ),
            (
                "size: 36, axis: \"horizontal\", scroller: \"window\"",
                "`virtual.axis: \"horizontal\"` cannot be combined with `scroller: \"window\"`",
            ),
            (
                "size: 36, headerRows: 1, axis: \"horizontal\"",
                "`virtual.headerRows` is for tables and grids",
            ),
            (
                "size: 36, horizontal: true",
                "does not support option `horizontal`. Supported options are `size`, `estimate`, `overscan`, `axis`,",
            ),
        ] {
            let source = virtual_list_source("const across = \"horizontal\"", "", "", options);
            let error = transform_component_module_with_package(
                &source,
                "virtual-rows.wc.tsx",
                &test_package(),
            )
            .expect_err(&format!("`{options}` should be rejected"));
            assert_contains(&error.to_string(), message);
        }

        let row = "<li key={id}>{id}</li>";
        for container in [
            "<table><tbody>$</tbody></table>",
            "<table>$</table>",
            r#"<div role="grid">$</div>"#,
            r#"<div role="table"><div role="rowgroup">$</div></div>"#,
            r#"<ul role="treegrid">$</ul>"#,
        ] {
            let error =
                compile_virtual_container_with(container, row, "size: 36, axis: \"horizontal\"")
                    .expect_err(&format!("`{container}` can't be horizontal"));
            assert_contains(
                &error.to_string(),
                "`virtual.axis: \"horizontal\"` can't be used in a table or grid",
            );
        }
    }

    #[test]
    fn transform_component_module_should_mark_an_axis_that_is_no_literal() {
        let prelude = "import { axis as imported } from \"./axis\"\nconst axis = \"horizontal\"";
        for (option, value, message) in [
            ("axis: ", "\"x\"", "must be \"vertical\" or \"horizontal\"."),
            ("axis: ", "axis", "must be written as a string literal"),
            ("", "axis", "must be written as a string literal"),
            ("axis: ", "imported", "must be written as a string literal"),
            (
                "axis: ",
                "`horizontal`",
                "must be written as a string literal",
            ),
            (
                "axis: ",
                "wide ? \"horizontal\" : \"vertical\"",
                "must be written as a string literal",
            ),
        ] {
            let source = virtual_list_source(
                prelude,
                "{ wide = false }: { wide?: boolean }",
                "",
                &format!("size: 36, {option}{value}"),
            );
            let error = transform_component_module_with_package(
                &source,
                "virtual-rows.wc.tsx",
                &test_package(),
            )
            .expect_err(&format!("`{option}{value}` should be rejected"));
            assert_contains(&error.to_string(), &format!("`virtual.axis` {message}"));
            let span = error.diagnostics("virtual-rows.wc.tsx")[0]
                .span
                .expect("span of the value");
            assert_eq!(&source[span.start..span.end], value);
        }
    }

    #[test]
    fn transform_component_module_should_orient_the_container_of_a_horizontal_list() {
        let row = r#"<div key={id} role="option">{id}</div>"#;
        let orientations = |container: &str, options: &str| {
            compile_virtual_container_with(container, row, options)
                .unwrap_or_else(|error| panic!("`{container}` should compile: {error}"))
                .matches("aria-orientation")
                .count()
        };
        let horizontal = "size: 36, axis: \"horizontal\"";
        for (container, expected) in [
            // Vertical by default, so a screen reader would announce the wrong keys.
            (r#"<div role="listbox">$</div>"#, 1),
            (r#"<ul role={"menu"}>$</ul>"#, 1),
            (r#"<div role="tree">$</div>"#, 1),
            (
                r#"<div role="listbox"><Show when={extra}>$</Show></div>"#,
                1,
            ),
            // Written out, once is enough.
            (
                r#"<div role="listbox" aria-orientation="vertical">$</div>"#,
                1,
            ),
            // A spread can change the role, so the author decides.
            (r#"<div role="listbox" {...extra}>$</div>"#, 0),
            (r#"<div {...extra} role="listbox">$</div>"#, 0),
            // These have no orientation, or belong to an element further up.
            ("<ul>$</ul>", 0),
            (r#"<div role="list">$</div>"#, 0),
            (r#"<div role="listbox"><ul>$</ul></div>"#, 0),
        ] {
            assert_eq!(orientations(container, horizontal), expected, "{container}");
        }
        assert_eq!(
            orientations(r#"<div role="listbox">$</div>"#, "size: 36"),
            0
        );
    }

    #[test]
    fn transform_component_module_should_lower_virtual_on_range_change() {
        let source = r#"
import { For, event, state } from "@naos-ui/core"

export function PagedList() {
  const rows = state<Array<{ id: number; title: string }>>([])
  const rangeChanged = event<{ start: number; end: number; count: number }>("range-change")

  return (
    <ul role="list">
      <For
        each={rows()}
        virtual={{ size: 36, scroller: "self", onRangeChange: (range) => rangeChanged.emit(range) }}
      >
        {(row) => <li key={row.id}>{row.title}</li>}
      </For>
    </ul>
  )
}
"#;

        let result =
            transform_component_module_with_package(source, "paged-list.wc.tsx", &test_package())
                .expect("onRangeChange virtual list should compile");

        assert_contains(&result.code, "RangeStart = -1;");
        assert_contains(&result.code, "RangeEnd = -1;");
        assert_contains(&result.code, "RangeCount = -1;");
        assert_contains(
            &result.code,
            "OnRangeChange = ((range) => this.#emit0(range));",
        );
        assert_contains(&result.code, "queueMicrotask(() => {");
        assert_contains(&result.code, "OnRangeChange({ start:");
    }

    #[test]
    fn transform_component_module_should_hand_each_virtual_list_to_its_ref() {
        let source = r#"
import { For, Show, state, type VirtualListHandle } from "@naos-ui/core"

export function Lists({ rows = [], onList }: {
  rows?: string[]
  onList?: (list: VirtualListHandle) => void
} = {}) {
  const open = state(false)
  let first = null as VirtualListHandle | null
  let second = null as VirtualListHandle | null
  return (
    <div>
      <button type="button" onClick={() => first?.scrollToIndex(500, { align: "start" })}>Go</button>
      <ul role="list">
        <For each={rows} virtual={{ size: 32, scroller: "self", ref: first }}>
          {(row) => <li key={row}>{row}</li>}
        </For>
      </ul>
      <Show
        when={open()}
        fallback={
          <ul role="list">
            <For each={rows} virtual={{ size: 32, scroller: "self", ref: (list) => onList?.(list) }}>
              {(row) => <li key={row}>{row}</li>}
            </For>
          </ul>
        }
      >
        <ul role="list">
          <For each={rows} virtual={{ size: 32, scroller: "self", ref: second }}>
            {(row) => <li key={row}>{row}</li>}
          </For>
        </ul>
      </Show>
    </div>
  )
}
"#;
        let js = transform_component_module_with_package(source, "lists.wc.tsx", &test_package())
            .expect("list refs should compile")
            .code;

        // Every list gets a handle of its own, also in both branches of a <Show>.
        assert_contains(
            &js,
            "this.#refs.first = { scrollToIndex: (index, options) => __naosRequestListJump(this[__naosKernel], ",
        );
        assert_contains(
            &js,
            "this.#refs.second = { scrollToIndex: (index, options) => __naosRequestListJump(this[__naosKernel], ",
        );
        assert_contains(
            &js,
            "({ scrollToIndex: (index, options) => __naosRequestListJump(this[__naosKernel], ",
        );
        assert_contains(
            &js,
            "(this.#refs.first ?? null)?.scrollToIndex(500, { align: \"start\" })",
        );
        for field in ["node3", "node6", "node8"] {
            assert_contains(
                &js,
                &format!("this.#{field}Virtual, this.#{field}Jump = [index, options]) }}"),
            );
        }
        // The jump runs after the list rendered the rows written before it.
        let update = js.find("    update(").expect("update");
        let new_items = js[update..].find("SyncItems(node3Driver, ").expect("items");
        let render = js[update..]
            .find("__naosReconcileKeyedNodes(this.#node3,")
            .expect("render");
        let jump = js[update..]
            .find("__naosRunListJump(this[__naosKernel], ")
            .expect("jump");
        assert!(new_items < render && render < jump);
        // A disconnect drops the jumps that still wait for rows or a viewport.
        let disconnected = &js[js.find("    disconnected() {").expect("disconnected")..];
        for field in ["node3", "node6", "node8"] {
            assert_contains(
                &disconnected[..disconnected.find("    },").expect("end")],
                &format!("this.#{field}Jump = undefined;"),
            );
        }
    }

    #[test]
    fn transform_component_module_should_only_emit_jumps_for_virtual_lists_with_a_ref() {
        let compile = |options: &str| {
            let source = format!(
                r#"
import {{ For, type VirtualListHandle }} from "@naos-ui/core"

export function Plain({{ rows = [] }}: {{ rows?: string[] }} = {{}}) {{
  {}
  return (
    <ul role="list">
      <For each={{rows}} virtual={{{{ size: 32, scroller: "self"{options} }}}}>
        {{(row) => <li key={{row}}>{{row}}</li>}}
      </For>
    </ul>
  )
}}
"#,
                if options.is_empty() {
                    ""
                } else {
                    "let list = null as VirtualListHandle | null"
                }
            );
            transform_component_module_with_package(&source, "plain.wc.tsx", &test_package())
                .expect("virtual list should compile")
                .code
        };
        let plain = compile("");
        assert!(!plain.contains("Jump"), "{plain}");
        assert!(!plain.contains("scrollToIndex"), "{plain}");
        assert!(!plain.contains("disconnected()"), "{plain}");
        assert!(compile(", ref: list").contains("Jump"));
        // The instance has no way in besides the ref.
        for removed in ["persist", "Persisted", "measure()", "range:"] {
            assert!(!plain.contains(removed), "{removed}: {plain}");
        }
    }

    #[test]
    fn transform_component_module_should_reject_invalid_virtual_list_refs() {
        let list = |options: &str| {
            format!(
                r#"<ul role="list"><For each={{rows}} virtual={{{{ size: 32, {options} }}}}>{{(row) => <li key={{row}}>{{row}}</li>}}</For></ul>"#
            )
        };
        let declared = "let list = null as VirtualListHandle | null";
        let cases = [
            (
                "a string",
                "",
                list("ref: \"list\""),
                "<For> `virtual.ref` must be a setup `let` variable or an inline arrow function",
            ),
            (
                "undefined",
                "",
                list("ref: undefined"),
                "<For> `virtual.ref` must be a setup `let` variable or an inline arrow function",
            ),
            (
                "a missing variable",
                "",
                list("ref: list"),
                "<For> `virtual.ref` needs a setup variable. Declare it with `let list = null as VirtualListHandle | null`",
            ),
            (
                "one variable for two lists",
                declared,
                format!("<div>{}{}</div>", list("ref: list"), list("ref: list")),
                "`list` is already used by another `ref`. Each virtual list needs its own variable.",
            ),
            (
                "one variable for an element and a list",
                declared,
                format!("<div><p ref={{list}} />{}</div>", list("ref: list")),
                "`list` is already used by another `ref`. Each virtual list needs its own variable.",
            ),
            (
                "a ref attribute on <For>",
                declared,
                r#"<ul role="list"><For each={rows} ref={list} virtual={{ size: 32 }}>{(row) => <li key={row}>{row}</li>}</For></ul>"#
                    .to_owned(),
                "<For> has no `ref` attribute. A virtual list takes it as an option",
            ),
            (
                "an unused variable",
                declared,
                list("overscan: 2"),
                "A setup `let` is only supported as a ref, `ref={list}` on an element or `virtual={{ ref: list }}` on a `<For>`.",
            ),
        ];
        for (label, setup, jsx, expected) in cases {
            let source = format!(
                r#"
import {{ For, type VirtualListHandle }} from "@naos-ui/core"

export function Bad({{ rows = [] }}: {{ rows?: string[] }} = {{}}) {{
  {setup}
  return {jsx}
}}
"#
            );
            let error =
                transform_component_module_with_package(&source, "bad.wc.tsx", &test_package())
                    .expect_err(&format!("{label} should be rejected"));
            let message = error.to_string();
            assert!(
                message.contains(expected),
                "expected `{label}` error to contain `{expected}`, got `{message}`"
            );
        }
    }

    #[test]
    fn transform_component_module_should_read_list_refs_only_from_a_for() {
        // `virtual` is an ordinary property of any other element.
        let source = r#"
import { state } from "@naos-ui/core"

export function Wrapper() {
  const rows = state<string[]>([])
  return <x-widget virtual={{ ref: rows }} onPick={() => rows.set([])} />
}
"#;
        let js = transform_component_module_with_package(source, "wrapper.wc.tsx", &test_package())
            .expect("an object property named `virtual` should compile")
            .code;
        assert_contains(&js, "{ ref: this.#accS0() }");
    }

    #[test]
    fn transform_component_module_should_reject_assignments_to_refs() {
        let compile = |handler: &str| {
            let source = format!(
                r#"
import {{ For, onConnected, type VirtualListHandle }} from "@naos-ui/core"

export function Written({{ rows = [] }}: {{ rows?: string[] }} = {{}}) {{
  let list = null as VirtualListHandle | null
  let field = null as HTMLInputElement | null
  onConnected(() => {{ {handler} }})
  return (
    <div>
      <input ref={{field}} />
      <ul role="list">
        <For each={{rows}} virtual={{{{ size: 32, ref: list }}}}>{{(row) => <li key={{row}}>{{row}}</li>}}</For>
      </ul>
    </div>
  )
}}
"#
            );
            transform_component_module_with_package(&source, "written.wc.tsx", &test_package())
        };
        for name in ["list", "field"] {
            for write in [
                "REF = null",
                "(REF) = null",
                "(REF as any) = null",
                "REF! = null",
                "REF ??= other",
                "REF += 1",
                "REF++",
                "--REF",
                "[REF] = others",
                "[REF = null] = others",
                "[...REF] = others",
                "({ REF } = others)",
                "({ REF = null } = others)",
                "({ a: REF, ...rest } = others)",
                "({ a: [REF] } = others)",
                "for (REF of others) others.pop()",
                "for (REF in others) others.pop()",
                "const release = () => { if (others) REF = null }; release()",
            ] {
                let handler = write.replace("REF", name);
                let error =
                    compile(&handler).expect_err(&format!("`{handler}` should be rejected"));
                assert!(
                    error.to_string().contains(&format!(
                        "`{name}` is a ref, so only the compiler assigns it."
                    )),
                    "{handler}: {error}"
                );
            }
        }
        for read in [
            "list?.scrollToIndex(1); field?.focus()",
            "if (field) field.value = 'a'",
            "let list = 1; list += 1",
            "for (let field of others) field = null",
            "((list) => { list = 1 })(2)",
            "function next(field = 1) { field++ } next()",
            "{ var field = 1; field = 2 }",
        ] {
            compile(read).unwrap_or_else(|error| panic!("`{read}` should compile: {error}"));
        }
        // The template's own handlers follow the same rule.
        let error = transform_component_module_with_package(
            r#"
export function Closing() {
  let field = null as HTMLInputElement | null
  return <div><input ref={field} /><button onClick={() => { field = null }}>Close</button></div>
}
"#,
            "closing.wc.tsx",
            &test_package(),
        )
        .expect_err("an assignment in a template handler should be rejected");
        assert!(error.to_string().contains("`field` is a ref"), "{error}");
    }

    #[test]
    fn transform_component_module_should_bind_refs_inside_a_show_fallback() {
        let source = r#"
import { Show, state } from "@naos-ui/core"

export function Fallback() {
  const open = state(false)
  let field = null as HTMLInputElement | null
  return (
    <div>
      <button type="button" onClick={() => field?.focus()}>Focus</button>
      <Show when={open()} fallback={<input ref={field} />}>
        <p>Open</p>
      </Show>
    </div>
  )
}
"#;
        let js =
            transform_component_module_with_package(source, "fallback.wc.tsx", &test_package())
                .expect("fallback ref should compile")
                .code;
        assert_contains(&js, "this.#refs.field = this.#node");
        assert_contains(&js, "(this.#refs.field ?? null)?.focus()");
    }

    #[test]
    fn transform_component_module_should_lower_virtual_scaled_true_and_max_size() {
        let source_default = r#"
import { For, state } from "@naos-ui/core"

export function MillionList() {
  const rows = state<Array<{ id: number; label: string }>>([])
  return (
    <ul>
      <For each={rows()} virtual={{ size: 36, scroller: "self", scaled: true }}>
        {(row) => <li key={row.id}>{row.label}</li>}
      </For>
    </ul>
  )
}
"#;
        let result_default = transform_component_module_with_package(
            source_default,
            "million-list.wc.tsx",
            &test_package(),
        )
        .expect("scaled: true virtual list should compile");
        assert_contains(
            &result_default.code,
            "scaledContainerDriver as __naosVirtualScaledContainerDriver",
        );
        assert!(
            !result_default.code.contains("__naosVirtualContainerDriver"),
            "scaled-only component should not import containerDriver"
        );
        assert_contains(&result_default.code, "__naosVirtualScaledContainerDriver(");
        assert!(!result_default.code.contains("maxScrollSize:"));

        let source_custom = r#"
import { For, state } from "@naos-ui/core"

export function CustomScaledList() {
  const rows = state<Array<{ id: number; label: string }>>([])
  return (
    <ul>
      <For each={rows()} virtual={{ size: 36, scroller: "self", scaled: { maxSize: 8000000 } }}>
        {(row) => <li key={row.id}>{row.label}</li>}
      </For>
    </ul>
  )
}
"#;
        let result_custom = transform_component_module_with_package(
            source_custom,
            "custom-scaled-list.wc.tsx",
            &test_package(),
        )
        .expect("scaled: { maxSize } virtual list should compile");
        assert_contains(&result_custom.code, "__naosVirtualScaledContainerDriver(");
        assert_contains(&result_custom.code, "maxScrollSize: 8000000,");
    }

    #[test]
    fn transform_component_module_should_reject_invalid_virtual_scaled_options() {
        let window_scaled = r#"
import { For, state } from "@naos-ui/core"

export function BadWindowScaled() {
  const rows = state<Array<{ id: number }>>([])
  return (
    <ul>
      <For each={rows()} virtual={{ size: 36, scroller: "window", scaled: true }}>
        {(row) => <li key={row.id}>{row.id}</li>}
      </For>
    </ul>
  )
}
"#;
        let err = transform_component_module_with_package(
            window_scaled,
            "bad-window-scaled.wc.tsx",
            &test_package(),
        )
        .expect_err("scaled + scroller: window should fail");
        assert!(
            err.to_string().contains("scroller: \"window\""),
            "unexpected error: {err}"
        );

        let negative_max = r#"
import { For, state } from "@naos-ui/core"

export function BadMaxSize() {
  const rows = state<Array<{ id: number }>>([])
  return (
    <ul>
      <For each={rows()} virtual={{ size: 36, scaled: { maxSize: 0 } }}>
        {(row) => <li key={row.id}>{row.id}</li>}
      </For>
    </ul>
  )
}
"#;
        let err = transform_component_module_with_package(
            negative_max,
            "bad-max-size.wc.tsx",
            &test_package(),
        )
        .expect_err("maxSize: 0 should fail");
        assert!(
            err.to_string().contains("maxSize"),
            "unexpected error: {err}"
        );
    }

    /// Transforms a component and checks that the generated module parses.
    fn transform_ok(source: &str, filename: &str) -> String {
        let code = match transform_component_module(source, filename) {
            Ok(result) => result.code,
            Err(error) => panic!("transform failed: {error}"),
        };
        let allocator = oxc_allocator::Allocator::default();
        let parsed = oxc_parser::Parser::new(
            &allocator,
            &code,
            oxc_span::SourceType::tsx().with_module(true),
        )
        .parse();
        assert!(
            parsed.diagnostics.is_empty(),
            "generated module should parse: {:?}\n{code}",
            parsed.diagnostics
        );
        code
    }

    #[test]
    fn event_handlers_should_evaluate_non_literal_expressions_before_the_call() {
        // Regression for #309: `cond ? a : b`, `a || b`, `async function`, and
        // `as` casts used to get `(event)` appended as raw text.
        let source = r#"
            import { state } from "@naos-ui/core";
            import { actions, cancel, save } from "./actions";

            export function Handlers({ onPick }: { onPick?: (event: Event) => void } = {}) {
              const busy = state(false);
              return (
                <div>
                  <button class="ternary" onClick={busy() ? cancel : save}>Go</button>
                  <button class="or" onClick={onPick || save}>Pick</button>
                  <button class="async" onClick={async function () { await Promise.resolve(); }}>Async</button>
                  <button class="cast" onClick={save as EventListener}>Cast</button>
                  <button class="ident" onClick={save}>Save</button>
                  <button class="member" onClick={actions.save}>Member</button>
                  <button class="optional" onClick={actions?.save}>Optional</button>
                  <button class="optional-computed" onClick={actions?.["save"]}>Optional computed</button>
                  <button class="computed-member" onClick={actions["save"]}>Computed</button>
                  <button class="bound" onClick={function () { save(); }.bind(null)}>Bound</button>
                  <button class="instantiated" onClick={actions?.save<string>}>Instantiated</button>
                </div>
              );
            }
        "#;

        let code = transform_ok(source, "handlers.wc.tsx");

        assert!(code.contains("(this.#s0 ? cancel : save)(__naosEvent, __naosEventSignal);"));
        assert!(!code.contains("this.#s0 ? cancel : save(__naosEvent"));
        assert!(code.contains("(this.#props.onPick || save)(__naosEvent, __naosEventSignal);"));
        assert!(code.contains("(async function () { await Promise.resolve(); })(__naosEvent);"));
        // The cast is erased in place, so the call still evaluates `save` first.
        let erased_cast = " ".repeat(" as EventListener".len());
        assert!(code.contains(&format!(
            "(save{erased_cast})(__naosEvent, __naosEventSignal);"
        )));
        assert!(code.contains("  save(__naosEvent, __naosEventSignal);"));
        assert!(code.contains("  actions.save(__naosEvent, __naosEventSignal);"));
        assert!(code.contains("  actions?.save(__naosEvent, __naosEventSignal);"));
        // Optional chains keep their short-circuit instead of throwing when
        // `actions` is absent.
        assert!(code.contains("  actions?.[\"save\"](__naosEvent, __naosEventSignal);"));
        assert!(code.contains("  actions[\"save\"](__naosEvent, __naosEventSignal);"));
        // A chain on a function literal must not start the statement with
        // `function`, so the whole call is parenthesized.
        assert!(
            code.contains(
                "  (function () { save(); }.bind(null)(__naosEvent, __naosEventSignal));"
            )
        );
        // A `<T>` instantiation keeps the optional chain's short-circuit.
        let erased_type_arguments = " ".repeat("<string>".len());
        assert!(code.contains(&format!(
            "  actions?.save{erased_type_arguments}(__naosEvent, __naosEventSignal);"
        )));
    }

    #[test]
    fn list_row_handlers_should_evaluate_non_literal_expressions_before_the_call() {
        // Regression for #309 on the keyed-list listener path.
        let source = r#"
            import { For, state } from "@naos-ui/core";
            import { cancel, save } from "./actions";

            export function Rows() {
              const rows = state([{ id: 1 }]);
              const busy = state(false);
              return (
                <ul>
                  <For each={rows()}>
                    {(row) => (
                      <li key={row.id}>
                        <button onClick={busy() ? cancel : save}>Go</button>
                        <button onClick={function () { save(); }.bind(null)}>Bound</button>
                      </li>
                    )}
                  </For>
                </ul>
              );
            }
        "#;

        let code = transform_ok(source, "rows.wc.tsx");

        assert!(code.contains("(this.#s1 ? cancel : save)(__naosEvent, __naosEventSignal);"));
        assert!(
            code.contains("(function () { save(); }.bind(null)(__naosEvent, __naosEventSignal));")
        );
        assert!(!code.contains("this.#s1 ? cancel : save(__naosEvent"));
    }

    #[test]
    fn lifecycle_callbacks_should_each_run_as_their_own_function() {
        // Regression for #310: callbacks were pasted into one method, so an
        // expression body's `return` skipped every later callback and
        // duplicate local declarations were a SyntaxError.
        let source = r#"
            import { onConnected, onDisconnected, state } from "@naos-ui/core";

            export function Lifecycle() {
              const count = state(0);
              onConnected(() => console.log("first"));
              onConnected(() => {
                const el = document.body;
                if (!el) return;
                console.log("second", el);
              });
              onConnected(() => {
                const el = document.head;
                const count = 2;
                console.log("third", el, count);
              });
              onDisconnected(() => console.log("first cleanup"));
              onDisconnected(() => console.log("second cleanup"));
              return <span>{count()}</span>;
            }
        "#;

        let code = transform_ok(source, "lifecycle.wc.tsx");

        // Several callbacks also run isolated through `runCallback`.
        assert!(code.contains("() => (() => console.log(\"first\"))());"));
        assert!(code.contains("() => (() => console.log(\"first cleanup\"))());"));
        assert!(code.contains("() => (() => console.log(\"second cleanup\"))());"));
        assert!(!code.contains("return console.log"));
        assert_eq!(code.matches("const el = ").count(), 2);
        let connected = code
            .split("    connected() {")
            .nth(1)
            .expect("connected method should be emitted");
        let first = connected.find("\"first\"").expect("first callback");
        let second = connected.find("\"second\"").expect("second callback");
        let third = connected.find("\"third\"").expect("third callback");
        assert!(first < second && second < third);
    }

    #[test]
    fn effect_and_lifecycle_callbacks_should_keep_async_and_nested_arrows() {
        // Regression for #311: bodies were cut at the first `=>`.
        let source = r#"
            import { computed, effect, onConnected, state } from "@naos-ui/core";

            export function Callbacks() {
              const items = state([1, 2]);
              const a = state(1);
              const total = computed(() => (a()) + (a()));
              const mapped = computed(() => items().map((x) => x * 2));
              effect(() => (a()) + (a()));
              effect(() => {
                items().forEach((x) => console.log(x));
              });
              onConnected(async () => {
                await Promise.resolve();
              });
              return <span>{total()}{mapped().length}</span>;
            }
        "#;

        let code = transform_ok(source, "callbacks.wc.tsx");

        assert!(code.contains("this.#cv0 = ((this.#s1) + (this.#s1));"));
        assert!(code.contains("this.#cv1 = (this.#s0.map((x) => x * 2));"));
        assert!(code.contains(
            "__naosRunEffect(__naosInstance, 0, null, null, () => (this.#s1) + (this.#s1));"
        ));
        assert!(code.contains("this.#s0.forEach((x) => console.log(x));"));
        assert!(code.contains("(async () => {"));
        assert!(code.contains("await Promise.resolve();"));
    }

    #[test]
    fn effect_dependencies_should_be_read_from_the_callback_body() {
        // Analyzing the whole arrow put its locals in a function scope, which
        // hid reads through local aliases and leaked loop bindings past the
        // loop. Both effects must rerun when `n` changes.
        let source = r#"
            import { effect, state } from "@naos-ui/core";

            export function Deps() {
              const n = state(0);
              const rows = state([1]);
              effect(() => {
                const read = n;
                console.log(read());
              });
              effect(() => {
                for (const n of rows()) {
                  void n;
                }
                console.log(n());
              });
              return <span>{n()}</span>;
            }
        "#;

        let code = transform_ok(source, "deps.wc.tsx");

        assert!(
            code.contains("    __naosRunEffect(__naosInstance, 0, null, null, () => {"),
            "an effect reading through a local alias must rerun conservatively:\n{code}"
        );
        assert!(
            code.contains(
                "    if (dirty & 3) __naosRunEffect(__naosInstance, 1, null, null, () => {"
            ),
            "the second effect must track `n` after the loop:\n{code}"
        );
    }

    #[test]
    fn callback_helpers_should_reject_non_arrow_callbacks() {
        // Regression for #311: function callbacks whose body contains a nested
        // arrow used to slip through and emit a broken module.
        for (helper, code) in [
            ("effect", DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK),
            ("onConnected", DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX),
            ("onDisconnected", DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX),
        ] {
            let source = format!(
                r#"
                    import {{ {helper}, state }} from "@naos-ui/core";

                    export function Rejected() {{
                      const items = state([1]);
                      {helper}(function tick() {{ items().forEach((x) => console.log(x)); }});
                      return <span>{{items().length}}</span>;
                    }}
                "#
            );
            assert_diagnostic(
                transform_component_module(&source, "rejected.wc.tsx"),
                "rejected.wc.tsx",
                code,
                &format!("{helper}() requires an arrow function callback"),
                "(() =>",
            );
        }
        assert_diagnostic(
            transform_component_module(
                r#"
                    import { computed, state } from "@naos-ui/core";

                    export function Rejected() {
                      const a = state(1);
                      const later = computed(async () => a());
                      return <span>{String(later())}</span>;
                    }
                "#,
                "rejected.wc.tsx",
            ),
            "rejected.wc.tsx",
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() callbacks must be synchronous",
            "(() =>",
        );
        assert_diagnostic(
            transform_component_module(
                r#"
                    import { computed, state } from "@naos-ui/core";

                    export function Rejected() {
                      const n = state(1);
                      const doubled = computed((value = n()) => value * 2);
                      return <span>{doubled()}</span>;
                    }
                "#,
                "rejected.wc.tsx",
            ),
            "rejected.wc.tsx",
            DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
            "computed() callbacks must not declare parameters",
            "(() =>",
        );
        assert_diagnostic(
            transform_component_module(
                r#"
                    import { effect, state } from "@naos-ui/core";

                    export function Rejected() {
                      const n = state(1);
                      effect((value = n()) => {
                        console.log(value);
                      });
                      return <span>{n()}</span>;
                    }
                "#,
                "rejected.wc.tsx",
            ),
            "rejected.wc.tsx",
            DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
            "effect() callbacks must not declare parameters",
            "(() =>",
        );
    }

    #[test]
    fn callback_helpers_should_reject_a_missing_callback() {
        for (statement, code, message) in [
            (
                "effect();",
                DIAGNOSTIC_CODE_UNSUPPORTED_EFFECT_CALLBACK,
                "effect() requires an arrow function callback",
            ),
            (
                "const later = computed();",
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPUTED_CALLBACK,
                "computed() requires an arrow function callback",
            ),
        ] {
            let source = format!(
                r#"
                    import {{ computed, effect, state }} from "@naos-ui/core";

                    export function Rejected() {{
                      const n = state(1);
                      {statement}
                      return <span>{{n()}}</span>;
                    }}
                "#
            );
            assert_diagnostic(
                transform_component_module(&source, "rejected.wc.tsx"),
                "rejected.wc.tsx",
                code,
                message,
                "(() =>",
            );
        }
    }

    #[test]
    fn callback_bodies_should_keep_multi_line_template_literals_verbatim() {
        // Regression for #325: bodies were re-emitted line by line with every
        // line trimmed, which rewrote template literal contents.
        let source = "import { effect, onConnected, state } from \"@naos-ui/core\";\n\
            \n\
            export function Verbatim() {\n\
            \x20 const out = state(\"\");\n\
            \x20 effect(() => {\n\
            \x20   out.set(`effect1\n\
            \x20   indented\n\
            \n\
            end`);\n\
            \x20 });\n\
            \x20 onConnected(() => {\n\
            \x20   out.set(`connected1\n\
            \x20   indented\n\
            \n\
            end`);\n\
            \x20 });\n\
            \x20 return <button onClick={() => {\n\
            \x20   out.set(`click1\n\
            \x20   indented\n\
            \n\
            end`);\n\
            \x20 }}>{out()}</button>;\n\
            }\n";

        let code = transform_ok(source, "verbatim.wc.tsx");

        for label in ["effect1", "connected1", "click1"] {
            assert!(
                code.contains(&format!("`{label}\n    indented\n\nend`")),
                "{label} template literal should be copied verbatim:\n{code}"
            );
        }
    }

    #[test]
    fn transform_request_should_default_sourcemap_to_true_and_allow_skipping() {
        let source = r#"
            import { state } from "@naos-ui/core";
            export function Counter() {
              const count = state(0);
              return <button onClick={() => count.set(count() + 1)}>{count()}</button>;
            }
        "#;

        let default_json = serde_json::json!({
            "source": source,
            "filename": "counter.wc.tsx",
            "package": test_package(),
        });
        let request: super::TransformRequest = serde_json::from_value(default_json)
            .expect("request should deserialize without sourcemap");
        assert_eq!(request.sourcemap, None);

        let with_default_map =
            super::transform_component_request(&request).expect("transform with default map");
        assert!(with_default_map.map.is_some());

        let without_map_request = super::TransformRequest {
            sourcemap: Some(false),
            dom_backend: Some("auto".to_owned()),
            ..request
        };
        let without_map = super::transform_component_request(&without_map_request)
            .expect("transform without map");
        assert!(without_map.map.is_none());
        assert!(!without_map.code.is_empty());
    }

    #[test]
    fn single_parse_erasure_should_reject_non_erasable_typescript_constructs() {
        for source in [
            "enum Color { Red }\nexport function BadEnum() { return <div>{Color.Red}</div>; }",
            "class Helper { constructor(private x: number) {} }\nexport function BadParamProp() { return <div>{new Helper(1)}</div>; }",
            "class Helper { m(@dec x: number) { return x; } }\nexport function BadParamDec() { return <div>{new Helper()}</div>; }",
            "namespace Helpers { export const x = 1; }\nexport function BadNs() { return <div>{Helpers.x}</div>; }",
        ] {
            let error = transform_component_module(source, "bad-ts.wc.tsx")
                .expect_err("non-erasable TS should be rejected");
            assert_eq!(
                error.diagnostics("bad-ts.wc.tsx")[0].code,
                DIAGNOSTIC_CODE_UNSUPPORTED_SYNTAX
            );
        }
    }

    #[test]
    fn wave2a_bitmask_overflow_for_more_than_31_sources() {
        let mut decls = String::new();
        let mut nodes = String::new();
        for index in 0..33 {
            decls.push_str(&format!("  const s{index} = state({index});\n"));
            nodes.push_str(&format!("      <span>{{s{index}()}}</span>\n"));
        }
        let source = format!(
            "import {{ state }} from \"@naos-ui/core\";\nexport function ManyStates() {{\n{decls}  return <div onClick={{() => {{ s0.set(1); s31.set(32); }}}}>\n{nodes}  </div>;\n}}\n"
        );
        let result = transform_component_module(&source, "many-states.wc.tsx")
            .expect("33-state component should compile cleanly");
        assert_contains(
            &result.code,
            "    update(__naosInstance, dirty, dirtyOverflow) {",
        );
        // First 31 sources use SMI bitmasks (bits 0..30) via sparse switch dispatch,
        // 32nd+ use overflow names.
        assert_contains(&result.code, "switch (__naosBit) {");
        assert_contains(&result.code, "case 1:");
        assert_contains(&result.code, "dirtyOverflow?.has(\"s31\")");
        assert_contains(&result.code, "dirtyOverflow?.has(\"s32\")");
        assert_contains(&result.code, "__naosMarkStateDirty(this[__naosKernel], 1);");
        assert_contains(
            &result.code,
            "__naosMarkStateDirty(this[__naosKernel], \"s31\");",
        );
        // Verify generated JS parses cleanly.
        let allocator = oxc_allocator::Allocator::default();
        let parsed =
            oxc_parser::Parser::new(&allocator, &result.code, oxc_span::SourceType::mjs()).parse();
        assert!(
            !parsed.fatal_error && parsed.diagnostics.is_empty(),
            "overflow component generated invalid JS: {:?}",
            parsed.diagnostics
        );
    }

    #[test]
    fn wave2a_per_computed_dependency_mask_and_sparse_bit_dispatch() {
        let source = r#"
            import { computed, state } from "@naos-ui/core";
            export function TodoMetrics() {
              const todos = state([{ done: false }]);
              const filter = state("all");
              const remaining = computed(() => todos().filter((t) => !t.done).length);
              const summary = computed(() => `${filter()}:${remaining()}`);
              return (
                <section>
                  <button onClick={() => todos.set([])}>{remaining()}</button>
                  <button onClick={() => filter.set("done")}>{summary()}</button>
                </section>
              );
            }
        "#;
        let result = transform_component_module(source, "todo-metrics.wc.tsx")
            .expect("todo metrics should compile");
        // `todos` (bit 1) invalidates both `remaining` (c0 = 1) and `summary` (c1 = 2) => cMask 3.
        assert_contains(
            &result.code,
            "__naosMarkStateDirty(this[__naosKernel], 1, 3);",
        );
        // `filter` (bit 2) invalidates ONLY `summary` (c1 = 2) => cMask 2, NOT `remaining`.
        assert_contains(
            &result.code,
            "__naosMarkStateDirty(this[__naosKernel], 2, 2);",
        );
        assert_contains(&result.code, "if (!(__k.cValid & 1))");
        assert_contains(&result.code, "if (!(__k.cValid & 2))");
        assert_not_contains(&result.code, "__naosComputedAccessor");

        // Sparse bit-dispatch switch for >= 8 independent single-bit bindings.
        let mut decls = String::new();
        let mut items = String::new();
        for index in 0..10 {
            decls.push_str(&format!("  const f{index} = state({index});\n"));
            items.push_str(&format!("      <span>{{f{index}()}}</span>\n"));
        }
        let sparse_source = format!(
            "import {{ state }} from \"@naos-ui/core\";\nexport function SparseGrid() {{\n{decls}  return <div>\n{items}  </div>;\n}}\n"
        );
        let sparse = transform_component_module(&sparse_source, "sparse-grid.wc.tsx")
            .expect("sparse grid should compile");
        assert_contains(&sparse.code, "switch (__naosBit) {");
    }

    #[test]
    fn wave2a_list_clone_node_vs_inert_document_and_list_level_keyed_selector() {
        let native_source = r#"
            import { For, state } from "@naos-ui/core";
            export function NativeRows() {
              const rows = state([{ id: "a", group: "g1", label: "Alpha" }]);
              const selected = state("a");
              const activeGroup = state("g1");
              const theme = state("light");
              const isSelected = (id: string) => selected() === id;
              const isGroup = (group: string) => activeGroup() === group;
              return (
                <ul>
                  <For each={rows()}>
                    {(row) => (
                      <li
                        key={row.id}
                        data-selected={isSelected(row.id)}
                        data-group={isGroup(row.group)}
                        data-theme={theme()}
                      >
                        {row.label}
                      </li>
                    )}
                  </For>
                </ul>
              );
            }
        "#;
        let native = transform_component_module(native_source, "native-rows.wc.tsx")
            .expect("native rows should compile");
        // Pure HTML row uses same-document cloneNode(true) without inertDocument.
        assert_contains(&native.code, ".cloneNode(true);");
        assert_not_contains(&native.code, "__naosInertEl");
        assert_not_contains(&native.code, "document.importNode");
        // List-level keyed selector registration: reuses row key for `isSelected(row.id)`
        // and stores custom key property for `isGroup(row.group)`.
        assert_contains(&native.code, "__naosRegisterKeyedList(");
        assert_not_contains(&native.code, "__naosRegisterKeyedBinding");
        // `externalDirty` gating in #patchRecord gates outer-only `theme()` separately.
        assert_contains(
            &native.code,
            "#node1PatchRecord(node1Record, row, node1Index, __naosDirty) {",
        );

        let custom_source = r#"
            import { For, state } from "@naos-ui/core";
            export function CustomRows() {
              const rows = state([{ id: "a", label: "Alpha" }]);
              return (
                <ul>
                  <For each={rows()}>
                    {(row) => <ui-row key={row.id}>{row.label}</ui-row>}
                  </For>
                </ul>
              );
            }
        "#;
        let custom = transform_component_module(custom_source, "custom-rows.wc.tsx")
            .expect("custom element rows should compile");
        assert_contains(&custom.code, "__naosInertEl(\"ui-row\"");
        assert_contains(&custom.code, "document.importNode(");
        assert_not_contains(&custom.code, ".cloneNode(true);");
    }

    #[test]
    fn template_backend_should_emit_direct_sibling_walks_and_cursor_loops() {
        let wide_source = r#"
            import { state } from "@naos-ui/core";
            export function WidePanel() {
              const a = state("x");
              const b = state("y");
              return (
                <section>
                  <div>0</div>
                  <div>1</div>
                  <div>2</div>
                  <div>3</div>
                  <div>4</div>
                  <div>5</div>
                  <div>6</div>
                  <div>{a()}{b()}</div>
                </section>
              );
            }
        "#;
        let result = transform_component_module_with_dom_backend(
            wide_source,
            "wide-panel.wc.tsx",
            DomBackend::Template,
        )
        .expect("wide template component should compile");
        assert_not_contains(&result.code, "resolveTemplateHoles");
        assert_not_contains(&result.code, "childNodes");
        assert_contains(&result.code, "for (let i = 0; i < 7; i++)");
        assert_contains(&result.code, "<!--naos-hole--><!--naos-hole-->");
    }

    #[test]
    fn compile_mode_should_control_dev_guards_inspect_and_duplicate_key_warnings() {
        let source = r#"
            import { For, computed, inspect, state } from "@naos-ui/core";

            export function ModeProbe() {
              const items = state([{ id: "a", label: "Alpha" }]);
              const count = computed(() => items().length);

              inspect(count());

              return (
                <section>
                  <ul>
                    <For each={items()}>
                      {(item) => <li key={item.id}>{item.label}</li>}
                    </For>
                  </ul>
                  <div class="virtual" role="listbox">
                    <For each={items()} virtual={{ size: 32 }}>
                      {(item) => <span key={item.id}>{item.label}</span>}
                    </For>
                  </div>
                </section>
              );
            }
        "#;

        let make_request = |mode| super::TransformRequest {
            source: source.to_owned(),
            filename: "mode-probe.wc.tsx".to_owned(),
            package: test_package(),
            dom_backend: None,
            sourcemap: Some(false),
            mode,
        };

        // Production omits #isDevelopment, inspect, warnDuplicateKey, and dev hydration throws.
        let prod =
            super::transform_component_request(&make_request(Some(super::CompileMode::Production)))
                .expect("production transform should succeed");
        assert_not_contains(&prod.code, "#isDevelopment");
        assert_not_contains(&prod.code, "import.meta.env");
        assert_not_contains(&prod.code, "console.debug");
        assert_not_contains(&prod.code, "warnDuplicateKey");
        assert_not_contains(&prod.code, "__naosWarnDuplicateKey");
        assert_not_contains(&prod.code, "throw error;");
        assert_contains(&prod.code, "  remount: true,\n");

        // Development emits direct dev paths without #isDevelopment or import.meta.env.
        let dev = super::transform_component_request(&make_request(Some(
            super::CompileMode::Development,
        )))
        .expect("development transform should succeed");
        assert_not_contains(&dev.code, "#isDevelopment");
        assert_not_contains(&dev.code, "import.meta.env");
        assert_contains(&dev.code, "console.debug(\"[naos] <\"");
        assert_not_contains(&dev.code, "if (import.meta.env");
        assert_contains(&dev.code, "warnDuplicateKey as __naosWarnDuplicateKey");
        assert_not_contains(&dev.code, "remount:");
        assert_not_contains(&dev.code, "try {");

        // Auto emits direct bundler-foldable import.meta.env?.DEV ?? true checks without #isDevelopment.
        let auto = super::transform_component_request(&make_request(None))
            .expect("auto transform should succeed");
        assert_not_contains(&auto.code, "#isDevelopment");
        assert_contains(
            &auto.code,
            "if (import.meta.env?.DEV ?? true) console.debug(",
        );
        assert_contains(
            &auto.code,
            "(import.meta.env?.DEV ?? true) ? (node2Key) => __naosWarnDuplicateKey(",
        );
        assert_contains(
            &auto.code,
            "if (import.meta.env?.DEV ?? true) __naosWarnDuplicateKey(",
        );
        assert_contains(&auto.code, "remount: !(import.meta.env?.DEV ?? true),");
    }

    #[test]
    fn compile_mode_parse_should_reject_unknown_values() {
        assert_eq!(
            super::CompileMode::parse(None).expect("default mode"),
            super::CompileMode::Auto
        );
        assert_eq!(
            super::CompileMode::parse(Some("development")).expect("dev mode"),
            super::CompileMode::Development
        );
        assert_eq!(
            super::CompileMode::parse(Some("production")).expect("prod mode"),
            super::CompileMode::Production
        );
        assert_eq!(
            super::CompileMode::parse(Some("auto")).expect("auto mode"),
            super::CompileMode::Auto
        );
        let error =
            super::CompileMode::parse(Some("staging")).expect_err("unknown mode should fail");
        assert!(error.to_string().contains("Unknown mode `staging`"));
    }

    #[test]
    fn explicit_reflect_option_controls_prop_reflection_and_keeps_observed_attributes() {
        // Default: no props reflect, all primitive props remain observed.
        let default_source = r#"
            export type CardProps = {
              active?: boolean
              count?: number
              label?: string
              items?: readonly string[]
            }
            export function Card({ active = false, count = 0, label = "", items = [] }: CardProps = {}) {
              return <div data-label={label}>{count}:{String(active)}:{items.length}</div>
            }
        "#;
        let default_module = analyze_component_module(default_source, "card.wc.tsx")
            .expect("default analysis should succeed");
        assert_eq!(default_module.options.reflect, PropReflection::None);
        assert!(default_module.props.iter().all(|prop| !prop.reflect));
        let default_result = transform_component_module(default_source, "card.wc.tsx")
            .expect("default transform should succeed");
        assert_not_contains(&default_result.code, "reflect: true");
        assert_contains(
            &default_result.code,
            "}, [__naosBooleanProp, __naosNumberProp, __naosStringProp, __naosRichProp]);",
        );

        // Explicit list (with `as const` and renamed local binding): reflects only listed props.
        let list_source = r#"
            import type { ComponentOptions } from "@naos-ui/core"
            export const options = { reflect: ["active", "label"] as const } satisfies ComponentOptions
            export function Card({ active = false, count = 0, label: heading = "" }) {
              return <div>{heading}:{count}:{String(active)}</div>
            }
        "#;
        let list_module = analyze_component_module(list_source, "card.wc.tsx")
            .expect("list analysis should succeed");
        assert_eq!(
            list_module.options.reflect,
            PropReflection::Props(vec!["active".to_owned(), "label".to_owned()])
        );
        let reflected: Vec<(&str, bool)> = list_module
            .props
            .iter()
            .map(|prop| (prop.prop_name.as_str(), prop.reflect))
            .collect();
        assert_eq!(
            reflected,
            vec![("active", true), ("count", false), ("label", true)]
        );
        let list_result = transform_component_module(list_source, "card.wc.tsx")
            .expect("list transform should succeed");
        assert_contains(
            &list_result.code,
            "}, [__naosBooleanProp, __naosNumberProp, __naosStringProp], {\n  active: { reflect: true },\n  heading: { name: \"label\", attribute: \"label\", reflect: true },\n});",
        );

        // `reflect: true`: reflects all primitive props, never rich props.
        let all_source = r#"
            import type { ComponentOptions } from "@naos-ui/core"
            export const options = { reflect: true } satisfies ComponentOptions
            export function Card({ active = false, count = 0, items = [] }: { active?: boolean; count?: number; items?: string[] } = {}) {
              return <div>{count}:{String(active)}:{items.length}</div>
            }
        "#;
        let all_module = analyze_component_module(all_source, "card.wc.tsx")
            .expect("all analysis should succeed");
        assert_eq!(all_module.options.reflect, PropReflection::All);
        let all_reflected: Vec<(&str, bool)> = all_module
            .props
            .iter()
            .map(|prop| (prop.prop_name.as_str(), prop.reflect))
            .collect();
        assert_eq!(
            all_reflected,
            vec![("active", true), ("count", true), ("items", false)]
        );
        let all_result = transform_component_module(all_source, "card.wc.tsx")
            .expect("all transform should succeed");
        assert_contains(
            &all_result.code,
            "}, [__naosBooleanProp, __naosNumberProp, __naosRichProp], {\n  active: { reflect: true },\n  count: { reflect: true },\n});",
        );

        // `reflect: false`: reflects nothing.
        let none_source = r#"
            import type { ComponentOptions } from "@naos-ui/core"
            export const options = { reflect: false } satisfies ComponentOptions
            export function Card({ active = false }) { return <div>{String(active)}</div> }
        "#;
        let none_result = transform_component_module(none_source, "card.wc.tsx")
            .expect("none transform should succeed");
        assert_not_contains(&none_result.code, "reflect: true");
    }

    #[test]
    fn reflect_option_diagnostics_reject_non_static_unknown_and_rich_props_with_spans() {
        let cases = [
            (
                "const flag = true\nexport const options = { reflect: flag }\nexport function Card({ active = false }) { return <div>{String(active)}</div> }",
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "flag",
            ),
            (
                "export const options = { reflect: \"active\" }\nexport function Card({ active = false }) { return <div>{String(active)}</div> }",
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "\"active\"",
            ),
            (
                "const key = \"active\"\nexport const options = { reflect: [key] }\nexport function Card({ active = false }) { return <div>{String(active)}</div> }",
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "key",
            ),
            (
                "const keys = [\"active\"]\nexport const options = { reflect: [...keys] }\nexport function Card({ active = false }) { return <div>{String(active)}</div> }",
                DIAGNOSTIC_CODE_UNSUPPORTED_COMPONENT_OPTIONS,
                "...keys",
            ),
            (
                "export const options = { reflect: [\"missing\"] }\nexport function Card({ active = false }) { return <div>{String(active)}</div> }",
                DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
                "\"missing\"",
            ),
            (
                "export const options = { reflect: [\"items\"] }\nexport function Card({ items = [] }: { items?: string[] } = {}) { return <div>{items.length}</div> }",
                DIAGNOSTIC_CODE_INVALID_REFLECT_PROP,
                "\"items\"",
            ),
        ];

        for (source, expected_code, expected_slice) in cases {
            let error = transform_component_module(source, "bad-reflect.wc.tsx")
                .expect_err("invalid reflect option should fail");
            let diagnostics = error.diagnostics_with_source("bad-reflect.wc.tsx", Some(source));
            assert_eq!(diagnostics.len(), 1);
            let diagnostic = &diagnostics[0];
            assert_eq!(diagnostic.code, expected_code);
            let span = diagnostic.span.expect("diagnostic should have a span");
            assert_eq!(&source[span.start..span.end], expected_slice);
            assert!(diagnostic.loc.is_some());
        }
    }
}
