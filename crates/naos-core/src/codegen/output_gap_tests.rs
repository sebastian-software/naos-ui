//! Regression tests for child text (#320), `<select value>` ordering (#237),
//! and the small output gaps of #372.

use super::hydration_marker_tests::hydrates;
use crate::{
    DomBackend, PackageContext, render_declarative_shadow_dom_module, transform_component_module,
    transform_component_module_with_dom_backend,
};

fn package() -> PackageContext {
    PackageContext {
        name: "@naos-ui/test".to_owned(),
        version: Some("1.0.0".to_owned()),
        tag_prefix: "x".to_owned(),
    }
}

fn transform(source: &str) -> String {
    match transform_component_module(source, "probe.wc.tsx", &package()) {
        Ok(result) => result.code,
        Err(error) => panic!("transform failed: {error}"),
    }
}

fn render(source: &str, props: Option<&str>) -> String {
    match render_declarative_shadow_dom_module(source, "probe.wc.tsx", &package(), props) {
        Ok(result) => result.template_html,
        Err(error) => panic!("DSD render failed: {error}"),
    }
}

const NULLISH_CHILDREN: &str = r#"
    import { For, state } from "@naos-ui/core";
    export function Probe({ maybe }: { maybe?: string } = {}) {
      const user = state<{ name: string } | null>(null);
      const ok = state(false);
      const on = state(true);
      const rows = state([{ id: 1, note: null }]);
      return (
        <p>
          <i>{user()?.name}</i>
          <b>{maybe}</b>
          <u>{ok() && "yes"}</u>
          <s>{on()}</s>
          <textarea>{ok() && "draft"}</textarea>
          <ul><For each={rows()}>{(row) => <li key={row.id}>{row.note}</li>}</For></ul>
        </p>
      );
    }
"#;

/// Joins a call that the compiler broke over several lines.
fn one_line(code: &str) -> String {
    let words = code.split_whitespace().collect::<Vec<_>>();
    words.join(" ").replace("( ", "(")
}

#[test]
fn child_expressions_should_render_nullish_and_boolean_values_as_nothing() {
    let code = transform(NULLISH_CHILDREN);
    assert!(code.contains("childText as __naosChildText"), "{code}");
    for expression in [
        "__naosChildText(this.#s0?.name)",
        "__naosChildText(this.#props.maybe)",
        "__naosChildText(this.#s1 && \"yes\")",
        "__naosChildText(this.#s2)",
        "__naosChildText(this.#s1 && \"draft\")",
        "__naosChildText(row.note)",
    ] {
        assert!(code.contains(expression), "{expression}\n{code}");
    }
    assert!(!code.contains("String(this.#s0?.name)"), "{code}");

    let template = transform_component_module_with_dom_backend(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const ok = state(false);
              return <div>{ok() && "yes"}</div>;
            }
        "#,
        "probe.wc.tsx",
        &package(),
        DomBackend::Template,
    )
    .unwrap_or_else(|error| panic!("template transform failed: {error}"))
    .code;
    assert!(
        template.contains("__naosChildText(this.#s0 && \"yes\")"),
        "{template}"
    );

    // The prerender agrees: no "false", "true" or "null" text.
    let html = render(NULLISH_CHILDREN, None);
    assert!(
        html.contains(r#"<u><!--naos:text2--><!--/--></u>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<s><!--naos:text3--><!--/--></s>"#),
        "{html}"
    );
    assert!(html.contains("></textarea>"), "{html}");
    for text in ["false", "true", "null"] {
        assert!(!html.contains(&format!(">{text}<")), "{text}: {html}");
    }
}

#[test]
fn child_expressions_should_still_render_numbers_and_strings() {
    let source = r#"
        export function Probe({ count = 0, label = "x" }: { count?: number; label?: string } = {}) {
          return <p><b>{count}</b><i>{label}</i></p>;
        }
    "#;
    let html = render(source, Some(r#"{"count":0,"label":"hi"}"#));
    assert!(html.contains(r#"<!--naos:text0-->0<!--/-->"#), "{html}");
    assert!(html.contains(r#"<!--naos:text1-->hi<!--/-->"#), "{html}");
}

#[test]
fn select_value_should_apply_after_its_list_options() {
    let code = transform(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b", "c"]);
              const choice = state("b");
              return (
                <select value={choice()}>
                  {options().map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              );
            }
        "#,
    );
    let list = code
        .find("const node1Items = __naosListItems(this.#s0)")
        .unwrap_or_else(|| panic!("list update missing\n{code}"));
    let value = code
        .find("if (dirty & 3) {\n        __naosSetValue(this.#node0, this.#s1);")
        .unwrap_or_else(|| panic!("select value should also run when the options change\n{code}"));
    assert!(
        list < value,
        "the value must be applied after the options\n{code}"
    );
}

#[test]
fn select_value_should_follow_options_nested_in_optgroups() {
    let code = transform(
        r#"
            import { For, state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b"]);
              const choice = state("b");
              return (
                <select value={choice()}>
                  <option value="">none</option>
                  <optgroup label="Letters">
                    <For each={options()}>{(option) => <option key={option} value={option}>{option}</option>}</For>
                  </optgroup>
                </select>
              );
            }
        "#,
    );
    let list = code
        .find("__naosListItems(this.#s0)")
        .unwrap_or_else(|| panic!("list update missing\n{code}"));
    let value = code
        .find("__naosSetValue(this.#node0, this.#s1);")
        .unwrap_or_else(|| panic!("select value missing\n{code}"));
    assert!(list < value, "{code}");
}

#[test]
fn mathml_should_be_created_in_the_mathml_namespace() {
    let code = one_line(&transform(
        r#"
            export function Probe({ x = "1" }: { x?: string } = {}) {
              return (
                <p>
                  <math><mrow><mi>{x}</mi><mo>+</mo><mtext><b>bold</b></mtext></mrow></math>
                  <svg><circle r="1" /></svg>
                </p>
              );
            }
        "#,
    ));
    let mathml = |tag: &str| format!(r#"__naosMathEl("{tag}""#);
    for tag in ["math", "mrow", "mi", "mo", "mtext"] {
        assert!(code.contains(&mathml(tag)), "{tag}\n{code}");
    }
    // Token elements are HTML integration points.
    assert!(code.contains(r#"__naosEl("b""#), "{code}");
    assert!(code.contains(r#"__naosEl("p""#), "{code}");
    assert!(code.contains(r#"__naosSvgEl("circle""#), "{code}");
}

#[test]
fn show_prerender_should_hide_the_inactive_branch_for_any_static_value() {
    let source = r#"
        import { Show } from "@naos-ui/core";
        export function Probe({ label = "", count = 0 }: { label?: string; count?: number } = {}) {
          return (
            <p>
              <Show when={label} fallback={<i>none</i>}><b>{label}</b></Show>
              <Show when={count} fallback="zero"><b>{count}</b></Show>
            </p>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"hi","count":0}"#));
    // `label` is truthy: the content shows and the fallback is hidden.
    assert!(
        html.contains(r#"<span style="display: none" data-naos-node="node1Fallback" hidden>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span style="display: contents" data-naos-node="node1Content">"#),
        "{html}"
    );
    // `0` is falsy: the content is hidden and the fallback shows.
    assert!(
        html.contains(r#"<span style="display: none" data-naos-node="node4Content" hidden>"#),
        "{html}"
    );
    assert!(
        html.contains(r#"<span style="display: contents" data-naos-node="node4Fallback">"#),
        "{html}"
    );
}

#[test]
fn invalid_derived_tag_names_should_be_reported_at_the_component_name() {
    let source = "export function Foo$Bar() {\n  return <p>hi</p>;\n}\n";
    let error = transform_component_module(source, "probe.wc.tsx", &package())
        .expect_err("`x-foo$bar` is not a valid custom element name");
    let diagnostics = error.diagnostics_with_source("probe.wc.tsx", Some(source));
    let diagnostic = &diagnostics[0];
    assert_eq!(diagnostic.code, "NAOS_INVALID_COMPONENT_NAME");
    let span = diagnostic.span.unwrap_or_else(|| panic!("{diagnostic:?}"));
    assert_eq!(&source[span.start..span.end], "Foo$Bar");
}

/// Review finding on #506: a spread after `value` must still win.
#[test]
fn select_value_should_keep_attribute_order_before_a_spread() {
    let code = transform(
        r#"
            import { state } from "@naos-ui/core";
            export function Probe() {
              const options = state(["a", "b"]);
              const fallback = state("a");
              const extra = state({ value: "b" });
              return (
                <select value={fallback()} {...extra()}>
                  {options().map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              );
            }
        "#,
    );
    let value = code
        .find("__naosSetValue(this.#node0, this.#s1);")
        .unwrap_or_else(|| panic!("select value missing\n{code}"));
    let spread = code
        .find("__naosApplySpreadAttributes(")
        .unwrap_or_else(|| panic!("spread missing\n{code}"));
    assert!(value < spread, "{code}");
}

/// Review findings on #506: a MathML `<template>` has no `content`, and
/// `<mglyph>`/`<malignmark>` stay MathML inside token elements.
#[test]
fn mathml_should_handle_template_and_token_element_exceptions() {
    let code = one_line(&transform(
        r#"
            export function Probe() {
              return (
                <math>
                  <template><mi>x</mi></template>
                  <mi><mglyph alt="a" /></mi>
                  <mtext><malignmark /><b>bold</b></mtext>
                </math>
              );
            }
        "#,
    ));
    assert!(!code.contains(".content.append("), "{code}");
    for tag in ["template", "mglyph", "malignmark"] {
        assert!(
            code.contains(&format!(r#"__naosMathEl("{tag}""#)),
            "{tag}\n{code}"
        );
    }
    assert!(code.contains(r#"__naosEl("b""#), "{code}");
}

/// Review findings on #506: `<svg>` inside MathML stays SVG, like the DSD
/// renderer's hydration markers, and MathML names are lowercased.
#[test]
fn mathml_should_keep_svg_and_lowercase_names() {
    let source = r#"
        export function Probe({ label = "x" }: { label?: string } = {}) {
          return <mAth><mRow><svg><title>{label}</title></svg><mI>y</mI></mRow></mAth>;
        }
    "#;
    let code = one_line(&transform(source));
    assert!(code.contains(r#"__naosSvgEl("svg""#), "{code}");
    for tag in ["math", "mrow", "mi"] {
        assert!(
            code.contains(&format!(r#"__naosMathEl("{tag}""#)),
            "{tag}\n{code}"
        );
    }
    // SVG `<title>` text hydrates through its own marker, as in the DSD.
    assert!(hydrates(&code, "text0"), "{code}");
    let html = render(source, None);
    assert!(html.contains(r#"<!--naos:text0-->x<!--/-->"#), "{html}");
}

/// #372 and #235: the Switch prerender shows only the first truthy branch,
/// and nothing from a condition it cannot evaluate on.
#[test]
fn switch_prerender_should_show_one_branch_at_most() {
    let source = r#"
        import { Match, Show, Switch } from "@naos-ui/core";
        export function Probe({ label = "", count = 0 }: { label?: string; count?: number } = {}) {
          return (
            <p>
              <Switch>
                <Match when={count}><b>count</b></Match>
                <Match when={label}><i>label</i></Match>
                <Match><u>default</u></Match>
              </Switch>
              <Switch>
                <Match when={Date.now() > 0}><b>now</b></Match>
                <Match when={label}><i>label</i></Match>
                <Match><u>default</u></Match>
              </Switch>
              <Show when={Date.now() > 0} fallback="later"><b>now</b></Show>
            </p>
          );
        }
    "#;
    let html = render(source, Some(r#"{"label":"hi","count":0}"#));
    let visible = |field: &str| {
        html.contains(&format!(
            r#"<span style="display: contents" data-naos-node="{field}">"#
        ))
    };
    let hidden = |field: &str| {
        html.contains(&format!(
            r#"<span style="display: none" data-naos-node="{field}" hidden>"#
        ))
    };
    // `0` is falsy, `"hi"` is truthy: only the second branch shows.
    assert!(hidden("node1Match0"), "{html}");
    assert!(visible("node1Match1"), "{html}");
    assert!(hidden("node1Match2"), "{html}");
    // An unknown condition first: every branch waits for hydration.
    for field in ["Match0", "Match1", "Match2"] {
        let field = format!("node5{field}");
        assert!(hidden(&field), "{field}\n{html}");
    }
    assert!(hidden("node9Content"), "{html}");
    assert!(hidden("node9Fallback"), "{html}");
}

#[test]
fn host_members_should_resolve_without_the_host_api() {
    let code = transform(
        r#"
        import { host, onConnected } from "@naos-ui/core";
        export function Probe() {
          onConnected(() => {
            host().element.title = host().id;
            host().root.addEventListener("click", () => {}, { signal: host().signal });
          });
          return <p onClick={function () { host().element.click(); }}>x</p>;
        }
    "#,
    );
    let code = one_line(&code);
    assert!(
        code.contains("this.title = __naosHostId(this[__naosKernel])"),
        "{code}"
    );
    assert!(
        code.contains("this[__naosKernel].root.addEventListener("),
        "{code}"
    );
    assert!(
        code.contains("signal: __naosLifecycleSignal(this[__naosKernel])"),
        "{code}"
    );
    // A plain function has its own `this`.
    assert!(code.contains("__naosSelf.click()"), "{code}");
}

#[test]
fn host_members_should_keep_the_handle_where_it_is_needed() {
    let probe = |body: &str| {
        one_line(&transform(&format!(
            r#"
            import {{ host, onConnected }} from "@naos-ui/core";
            export function Probe() {{
              onConnected(() => {{ {body} }});
              return <p>x</p>;
            }}
        "#
        )))
    };
    // `this = …` would not parse, so the write stays on the handle.
    let written = probe("(host() as any).element = null;");
    assert!(!written.contains("this = null"), "{written}");
    assert!(written.contains(".element = null"), "{written}");
    // Everything else on the handle still comes from the host API.
    let updated = probe("host().update();");
    assert!(updated.contains("hostApi as __naosHostApi"), "{updated}");
    // A local variable of the same name is not the import.
    let shadowed = probe("const host = () => ({ element: 1 }); console.log(host().element);");
    assert!(
        shadowed.contains("console.log(host().element)"),
        "{shadowed}"
    );
    // Without a use of the handle itself, its API is not imported.
    let element = probe("host().element.focus();");
    assert!(element.contains("this.focus()"), "{element}");
    assert!(!element.contains("__naosHostApi"), "{element}");
}

/// Compiles a statement inside `onConnected()`; the output has to parse.
fn connected(body: &str) -> String {
    let code = transform(&format!(
        r#"
        import {{ host, onConnected, state }} from "@naos-ui/core";
        export function Probe() {{
          const count = state(0);
          onConnected(() => {{ {body} }});
          return <p>{{count()}}</p>;
        }}
    "#
    ));
    let allocator = oxc_allocator::Allocator::default();
    let parsed = oxc_parser::Parser::new(&allocator, &code, oxc_span::SourceType::mjs()).parse();
    assert!(
        !parsed.panicked && parsed.errors.is_empty(),
        "{:?}\n{code}",
        parsed.errors
    );
    one_line(&code)
}

#[test]
fn lowered_operands_should_stay_apart_from_the_keyword_before_them() {
    let code = connected("console.log(typeof(host()).id, (() => { return(host()).element })())");
    assert!(code.contains("typeof __naosHostId("), "{code}");
    assert!(code.contains("return this"), "{code}");
    let code = connected("console.log(typeof(count)())");
    assert!(code.contains("typeof this.#s0"), "{code}");
}

#[test]
fn writing_or_deleting_a_host_member_should_only_touch_the_handle() {
    for body in [
        "delete (host() as any).root;",
        "delete ((host() as any).root);",
        "(function () { delete (host() as any).element; })();",
        "(host().element as any) = null;",
        "[(host() as any).root] = [1];",
        "for ((host() as any).id of [1]) {}",
        "(host() as any).id++;",
    ] {
        let code = connected(body);
        assert!(code.contains(".#host()"), "{body}\n{code}");
        assert!(!code.contains("[__naosKernel].root"), "{body}\n{code}");
    }
    // A property of the element itself is still reached directly.
    let code = connected("delete (host().element as any).label;");
    assert!(code.contains("delete (this ).label"), "{code}");
}

#[test]
fn authored_arrows_should_not_see_the_arguments_of_generated_methods() {
    let code = connected("console.log(arguments[0], { arguments })");
    assert!(
        code.contains("console.log([][0], { arguments: [] })"),
        "{code}"
    );
    let code = connected("(function () { console.log(arguments[0]); })(1)");
    assert!(code.contains("console.log(arguments[0])"), "{code}");
    // A computed class key runs outside the class.
    let code = connected("class A { [arguments[0]]() { return arguments; } [arguments[1]] = 1; }");
    assert!(
        code.contains("class A { [[][0]]() { return arguments; } [[][1]] = 1; }"),
        "{code}"
    );
}

#[test]
fn authored_arrows_without_bindings_should_not_see_the_arguments_either() {
    let result = one_line(&transform(
        r#"
        import { onConnected } from "@naos-ui/core";
        export function Probe() {
          onConnected(() => { console.log(arguments[0]); });
          return <p>static</p>;
        }
    "#,
    ));
    assert!(result.contains("console.log([][0])"), "{result}");
}

#[test]
fn new_should_construct_the_authored_target_not_a_lowered_helper() {
    let code = connected("new(host()).id.constructor(host().id)");
    assert!(
        code.contains("new(__naosHostId(this[__naosKernel])).constructor(__naosHostId("),
        "{code}"
    );
    let code = connected("new (host()).signal.constructor.Thing()");
    assert!(code.contains("new (__naosLifecycleSignal("), "{code}");
}

/// The handle creates the signal with its first use. A component that can ask
/// for it while it disconnects has to keep that, or the signal is born aborted.
#[test]
fn host_access_should_keep_the_handle_if_the_signal_may_be_read_during_disconnect() {
    let component = |hooks: &str, handler: &str| {
        one_line(&transform(&format!(
            r#"
            import {{ host, on, onConnected, onDisconnected }} from "@naos-ui/core";
            export function Probe() {{
              onConnected(() => {{ host().element.title = "ready"; }});
              {hooks}
              return <button onClick={{{handler}}}>x</button>;
            }}
        "#
        )))
    };
    let plain = "() => {}";
    let with_signal = "on((event, signal) => save(signal))";
    let reads_signal = "onDisconnected(() => { save(host().signal); });";
    let escapes = "onDisconnected(() => { save(host()); });";
    for (hooks, handler) in [
        (reads_signal, plain),
        (escapes, plain),
        ("onConnected(() => { save(host().signal); });", with_signal),
    ] {
        let code = component(hooks, handler);
        assert!(code.contains("this.#host().element.title"), "{code}");
        assert!(!code.contains("__naosLifecycleSignal"), "{code}");
    }
    for (hooks, handler) in [
        ("onDisconnected(() => { host().root.append(); });", plain),
        ("onConnected(() => { save(host().signal); });", plain),
        ("", with_signal),
    ] {
        let code = component(hooks, handler);
        assert!(code.contains("this.title = "), "{code}");
        assert!(!code.contains("__naosHostApi"), "{code}");
    }
}
